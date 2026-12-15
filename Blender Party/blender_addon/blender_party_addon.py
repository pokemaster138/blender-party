bl_info = {
    "name": "Blender Party",
    "author": "Blender Party",
    "version": (0, 4, 0),
    "blender": (3, 6, 0),
    "location": "View3D > Sidebar > Blender Party",
    "description": "Connect to a Blender Party room, receive prompts and submit GLB models",
    "category": "3D View",
}

import bpy
import json
import time
import tempfile
import os
import urllib.request
import urllib.error
import base64
from bpy.props import StringProperty
from bpy.types import Operator, Panel

# Network requests run in a worker thread. Blender API calls (export) run only on main thread.
_state = {"connected": False, "prompt": "", "phase": "Desconectado", "deadline": 0.0,
          "room": "", "player": "", "token": "", "message": "", "auto_sent": False, "server": "", "round": 0}

def _http_json(url, payload=None, timeout=8, token=""):
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    headers = {"Content-Type":"application/json"}
    if token:
        headers["Authorization"] = "Bearer " + token
    req = urllib.request.Request(url, data=data, headers=headers)
    with urllib.request.urlopen(req, timeout=timeout) as response:
        return json.loads(response.read().decode("utf-8"))

def _server_url():
    return bpy.context.scene.bp_server.rstrip("/")

def _request(path, payload=None, timeout=15, token=None):
    return _http_json(_server_url() + path, payload, timeout, token or _state.get("token", ""))

def _export_glb():
    """Export visible/selected mesh objects to a temporary GLB without changing the scene."""
    view_layer = bpy.context.view_layer
    original_mode = bpy.context.object.mode if bpy.context.object else 'OBJECT'
    original_active = view_layer.objects.active
    original_selected = list(bpy.context.selected_objects)
    if original_mode != 'OBJECT':
        bpy.ops.object.mode_set(mode='OBJECT')
    objects = [o for o in original_selected if o.type == 'MESH']
    if not objects:
        objects = [o for o in bpy.context.scene.objects if o.type == 'MESH' and o.visible_get()]
    if not objects:
        if original_mode != 'OBJECT' and original_active:
            bpy.ops.object.mode_set(mode=original_mode)
        raise RuntimeError("Nenhuma mesh selecionada ou visível para exportar.")

    fd, path = tempfile.mkstemp(suffix=".glb")
    os.close(fd)
    try:
        bpy.ops.object.select_all(action='DESELECT')
        for obj in objects:
            obj.select_set(True)
        view_layer.objects.active = objects[0]
        bpy.ops.export_scene.gltf(
            filepath=path,
            export_format='GLB',
            use_selection=True,
            export_apply=False,
            export_materials='EXPORT',
            export_image_format='AUTO'
        )
    except Exception:
        if os.path.exists(path):
            os.remove(path)
        raise
    finally:
        # Restore the user's selection, active object and edit mode.
        try:
            bpy.ops.object.select_all(action='DESELECT')
            for obj in original_selected:
                if obj.name in view_layer.objects:
                    obj.select_set(True)
            if original_active and original_active.name in view_layer.objects:
                view_layer.objects.active = original_active
            if original_mode != 'OBJECT' and original_active:
                bpy.ops.object.mode_set(mode=original_mode)
        except Exception:
            pass
    return path

def _submit():
    if _state["auto_sent"]:
        return
    _state["auto_sent"] = True
    try:
        path = _export_glb()
        with open(path, "rb") as f:
            encoded = base64.b64encode(f.read()).decode("ascii")
        result = _request("/api/addon/upload", {
            "fileName": os.path.basename(path), "data": "data:model/gltf-binary;base64," + encoded
        }, timeout=60, token=_state["token"])
        _state["message"] = "Modelo enviado!" if result.get("ok") else result.get("error", "Falha no envio.")
    except Exception as exc:
        _state["message"] = "Erro no envio: " + str(exc)
        _state["auto_sent"] = False
    finally:
        try:
            if 'path' in locals() and os.path.exists(path): os.remove(path)
        except Exception:
            pass

class BP_OT_connect(Operator):
    bl_idname = "bp.connect"
    bl_label = "Conectar à sala"
    def execute(self, context):
        scene = context.scene
        try:
            result = _request("/api/addon/connect", {}, token=scene.bp_token.strip())
            if not result.get("ok"): raise RuntimeError(result.get("error","Falha ao conectar"))
            _state.update(connected=True, room=result.get("roomCode", ""), player=result.get("playerName", ""),
                          server=scene.bp_server.rstrip("/"), token=scene.bp_token.strip(), phase="Conectado", message="Conectado. Aguardando rodada.", auto_sent=False)
            scene.bp_room = _state["room"]
            scene.bp_player = _state["player"]
            _apply_server_state(result)
        except Exception as exc:
            self.report({'ERROR'}, str(exc)); return {'CANCELLED'}
        return {'FINISHED'}

class BP_OT_disconnect(Operator):
    bl_idname = "bp.disconnect"
    bl_label = "Desconectar"
    def execute(self, context):
        if _state["connected"]:
            try:
                _request("/api/addon/disconnect", {}, timeout=3, token=_state["token"])
            except Exception:
                pass
        _state.update(connected=False, phase="Desconectado", prompt="", deadline=0.0, message="Addon desconectado.", auto_sent=False)
        return {'FINISHED'}

class BP_OT_submit(Operator):
    bl_idname = "bp.submit"
    bl_label = "Enviar modelo agora"
    def execute(self, context):
        _submit()
        self.report({'INFO'}, _state["message"])
        return {'FINISHED'}

class BP_PT_panel(Panel):
    bl_label = "Blender Party"
    bl_idname = "BP_PT_panel"
    bl_space_type = 'VIEW_3D'
    bl_region_type = 'UI'
    bl_category = "Blender Party"
    def draw(self, context):
        layout = self.layout
        scene = context.scene
        col = layout.column(align=True)
        col.prop(scene, "bp_server")
        col.prop(scene, "bp_token")
        row = col.row(align=True)
        row.operator("bp.connect", icon='LINKED')
        row.operator("bp.disconnect", icon='UNLINKED')
        layout.separator()
        layout.label(text="Jogador: " + (_state["player"] or "—"))
        layout.label(text="Sala: " + (_state["room"] or "—"))
        layout.label(text="Rodada: %d" % _state["round"])
        layout.label(text="Tema: " + (_state["prompt"] or "Aguardando..."))
        remaining = max(0, int(_state["deadline"] - time.time())) if _state["deadline"] else 0
        layout.label(text="Tempo: %02d:%02d" % (remaining//60, remaining%60), icon='TIME')
        layout.label(text=_state["phase"])
        layout.operator("bp.submit", icon='EXPORT')
        layout.label(text=_state["message"] or "Pronto")

def _timer():
    if _state["connected"]:
        try:
            result = _request("/api/addon/state", timeout=3, token=_state["token"])
            if result.get("ok"):
                _apply_server_state(result)
                if result.get("submitNow") and not _state["auto_sent"]:
                    _submit()
        except urllib.error.HTTPError as exc:
            if exc.code == 401:
                _state["connected"] = False
                _state["phase"] = "Código inválido/expirado"
                _state["message"] = "Este código não está mais autorizado. Gere outro no site."
            else:
                _state["phase"] = "Reconectando"
                _state["message"] = "Sem conexão; tentando novamente: " + str(exc)
        except Exception as exc:
            _state["phase"] = "Reconectando"
            _state["message"] = "Sem conexão; tentando novamente: " + str(exc)
        if _state["deadline"] and time.time() >= _state["deadline"] and not _state["auto_sent"]:
            _submit()
    return 1.0

def _apply_server_state(result):
    _state["room"] = result.get("roomCode", _state["room"])
    _state["player"] = result.get("playerName", _state["player"])
    _state["round"] = int(result.get("round", _state["round"]) or 0)
    phase = result.get("phase", "lobby")
    if phase == "modeling" and result.get("prompt"):
        if result["prompt"] != _state["prompt"] or not _state["deadline"]:
            _state["prompt"] = result["prompt"]
            _state["deadline"] = time.time() + float(result.get("remainingSeconds") or 0)
            _state["auto_sent"] = False
        _state["phase"] = "Modelando"
    else:
        if phase == "modeling":
            _state["phase"] = "Enviado" if result.get("submitted") else "Aguardando rodada"
        else:
            _state["phase"] = {"lobby": "No lobby", "guessing": "Adivinhação", "round-end": "Fim da rodada"}.get(phase, phase)
        _state["prompt"] = ""
        _state["deadline"] = 0

def register():
    bpy.types.Scene.bp_server = StringProperty(name="Servidor", default="https://SEU-SERVICO.onrender.com")
    bpy.types.Scene.bp_room = StringProperty(name="Código da sala", default="", options={'HIDDEN'})
    bpy.types.Scene.bp_player = StringProperty(name="Jogador", default="", options={'HIDDEN'})
    bpy.types.Scene.bp_token = StringProperty(name="Código individual", default="", subtype="PASSWORD")
    bpy.utils.register_class(BP_OT_connect)
    bpy.utils.register_class(BP_OT_disconnect)
    bpy.utils.register_class(BP_OT_submit)
    bpy.utils.register_class(BP_PT_panel)
    if not bpy.app.timers.is_registered(_timer):
        bpy.app.timers.register(_timer, first_interval=1.0, persistent=True)

def unregister():
    if bpy.app.timers.is_registered(_timer):
        bpy.app.timers.unregister(_timer)
    bpy.utils.unregister_class(BP_PT_panel)
    bpy.utils.unregister_class(BP_OT_disconnect)
    bpy.utils.unregister_class(BP_OT_submit)
    bpy.utils.unregister_class(BP_OT_connect)
    del bpy.types.Scene.bp_server
    del bpy.types.Scene.bp_room
    del bpy.types.Scene.bp_player
    del bpy.types.Scene.bp_token

if __name__ == "__main__":
    register()
