bl_info = {
    "name": "Blender Party",
    "author": "Blender Party",
    "version": (0, 3, 0),
    "blender": (3, 6, 0),
    "location": "View3D > Sidebar > Blender Party",
    "description": "Connect to a Blender Party room, receive prompts and submit GLB models",
    "category": "3D View",
}

import bpy
import json
import time
import threading
import tempfile
import os
import urllib.request
import urllib.error
import base64
import urllib.parse
from bpy.props import StringProperty, IntProperty, BoolProperty, FloatProperty
from bpy.types import Operator, Panel, PropertyGroup

# Network requests run in a worker thread. Blender API calls (export) run only on main thread.
_state = {"connected": False, "prompt": "", "phase": "Disconnected", "deadline": 0.0,
          "room": "", "player": "", "token": "", "message": "", "auto_sent": False, "server": ""}

def _http_json(url, payload=None, timeout=8):
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    req = urllib.request.Request(url, data=data, headers={"Content-Type":"application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as response:
        return json.loads(response.read().decode("utf-8"))

def _socketio_poll(server, room, player, callback):
    # Minimal Socket.IO is not implemented with raw HTTP. Add-on uses a small polling endpoint
    # exposed by the server in the next iteration; for this MVP, websocket client dependency
    # is avoided to keep installation simple. Server API endpoints below provide polling.
    pass

def _server_url():
    return bpy.context.scene.bp_server.rstrip("/")

def _request(path, payload=None, timeout=15):
    return _http_json(_server_url() + path, payload, timeout)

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
            "code": _state["room"], "token": _state["token"],
            "fileName": os.path.basename(path), "data": "data:model/gltf-binary;base64," + encoded
        }, timeout=60)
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
            result = _request("/api/addon/connect", {"code":scene.bp_room.upper(), "token":scene.bp_token.strip()})
            if not result.get("ok"): raise RuntimeError(result.get("error","Falha ao conectar"))
            _state.update(connected=True, room=scene.bp_room.upper(), player=scene.bp_player,
                          server=scene.bp_server.rstrip("/"), token=scene.bp_token.strip(), phase="Conectado", message="Conectado. Aguardando rodada.", auto_sent=False)
        except Exception as exc:
            self.report({'ERROR'}, str(exc)); return {'CANCELLED'}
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
        col.prop(scene, "bp_room")
        col.prop(scene, "bp_player")
        col.prop(scene, "bp_token")
        col.operator("bp.connect", icon='LINKED')
        layout.separator()
        layout.label(text="Tema: " + (_state["prompt"] or "Aguardando..."))
        remaining = max(0, int(_state["deadline"] - time.time())) if _state["deadline"] else 0
        layout.label(text="Tempo: %02d:%02d" % (remaining//60, remaining%60), icon='TIME')
        layout.label(text=_state["phase"])
        layout.operator("bp.submit", icon='EXPORT')
        layout.label(text=_state["message"] or "Pronto")

def _timer():
    if _state["connected"]:
        try:
            result = _request("/api/addon/state?code=%s&token=%s" % (
                _state["room"], urllib.parse.quote(_state["token"])), timeout=3)
            if result.get("ok"):
                if result.get("submitNow") and not _state["auto_sent"]:
                    _submit()
                if result.get("phase") == "modeling" and result.get("prompt"):
                    if result.get("prompt") != _state["prompt"] or not _state["deadline"]:
                        _state["prompt"] = result["prompt"]
                        _state["deadline"] = float(result.get("deadline") or 0) / 1000.0
                        _state["auto_sent"] = False
                        _state["phase"] = "Modelando"
                elif result.get("phase") != "modeling":
                    _state["phase"] = result.get("phase", "Aguardando")
                    _state["prompt"] = ""
                    _state["deadline"] = 0
        except Exception as exc:
            _state["message"] = "Sem conexão: " + str(exc)
        if _state["deadline"] and time.time() >= _state["deadline"] and not _state["auto_sent"]:
            _submit()
    return 1.0

def register():
    bpy.types.Scene.bp_server = StringProperty(name="Servidor", default="https://SEU-SERVICO.onrender.com")
    bpy.types.Scene.bp_room = StringProperty(name="Código da sala", default="")
    bpy.types.Scene.bp_player = StringProperty(name="Jogador", default="Player")
    bpy.types.Scene.bp_token = StringProperty(name="Chave privada do addon", default="", subtype="PASSWORD")
    bpy.utils.register_class(BP_OT_connect)
    bpy.utils.register_class(BP_OT_submit)
    bpy.utils.register_class(BP_PT_panel)
    if not bpy.app.timers.is_registered(_timer):
        bpy.app.timers.register(_timer, first_interval=1.0, persistent=True)

def unregister():
    if bpy.app.timers.is_registered(_timer):
        bpy.app.timers.unregister(_timer)
    bpy.utils.unregister_class(BP_PT_panel)
    bpy.utils.unregister_class(BP_OT_submit)
    bpy.utils.unregister_class(BP_OT_connect)
    del bpy.types.Scene.bp_server
    del bpy.types.Scene.bp_room
    del bpy.types.Scene.bp_player
    del bpy.types.Scene.bp_token

if __name__ == "__main__":
    register()
