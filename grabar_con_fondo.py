import time
import datetime
from pathlib import Path
from urllib.request import urlretrieve

import cv2
import mediapipe as mp
import numpy as np
from mediapipe.tasks import python
from mediapipe.tasks.python import vision


def asegurar_modelo(modelo_path: Path) -> Path:
    """Descarga el modelo de segmentacion si no existe localmente."""
    if modelo_path.exists():
        return modelo_path

    url_modelo = (
        "https://storage.googleapis.com/mediapipe-models/"
        "image_segmenter/selfie_multiclass_256x256/float32/latest/"
        "selfie_multiclass_256x256.tflite"
    )
    print("Descargando modelo de segmentacion de MediaPipe...")
    urlretrieve(url_modelo, str(modelo_path))
    print(f"Modelo guardado en: {modelo_path}")
    return modelo_path


def main() -> None:
    # --- PREPARATIVOS DE CARPETAS ---
    carpeta_grabaciones = Path("grabaciones")
    carpeta_grabaciones.mkdir(exist_ok=True) # Crea la carpeta si no existe

    # 1. Preparar modelo para la API de MediaPipe.
    ruta_modelo = asegurar_modelo(Path("selfie_multiclass_256x256.tflite"))

    opciones = vision.ImageSegmenterOptions(
        base_options=python.BaseOptions(model_asset_path=str(ruta_modelo)),
        running_mode=vision.RunningMode.VIDEO,
        output_category_mask=True,
        output_confidence_masks=False,
    )

    # 2. Encender la camara.
    cap = cv2.VideoCapture(0)
    if not cap.isOpened():
        raise RuntimeError("No se pudo abrir la camara.")

    ancho = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    alto = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    fps_camara = cap.get(cv2.CAP_PROP_FPS)
    fps = fps_camara if fps_camara and fps_camara > 1 else 20.0

    # 3. Cargar imagen de fondo.
    imagen_fondo = cv2.imread("fondo.jpg")
    if imagen_fondo is None:
        print("Error: No se encontro 'fondo.jpg'. Se usara un fondo verde.")
        imagen_fondo = np.zeros((alto, ancho, 3), dtype=np.uint8)
        imagen_fondo[:] = (0, 255, 0)
    else:
        imagen_fondo = cv2.resize(imagen_fondo, (ancho, alto))

    # --- CONFIGURACIÓN DEL BOTÓN Y ESTADO DE GRABACIÓN ---
    # Un diccionario para manejar el estado y poder acceder a el desde la funcion del clic
    estado = {
        "grabando": False,
        "video_writer": None
    }
    
    # Coordenadas y tamano del boton [X, Y, Ancho, Alto]
    btn_rect = [20, 20, 160, 50]

    # Funcion que se ejecuta cuando haces clic en la ventana
    def manejar_click(evento, x, y, flags, param):
        if evento == cv2.EVENT_LBUTTONDOWN:
            bx, by, bw, bh = btn_rect
            # Verificar si el clic fue dentro del area del boton
            if bx <= x <= bx + bw and by <= y <= by + bh:
                if not estado["grabando"]:
                    # --- EMPEZAR A GRABAR ---
                    fecha_hora = datetime.datetime.now().strftime("%Y%m%d_%H%M%S")
                    nombre_archivo = carpeta_grabaciones / f"video_{fecha_hora}.avi"
                    codigo_video = cv2.VideoWriter_fourcc(*"XVID")
                    estado["video_writer"] = cv2.VideoWriter(str(nombre_archivo), codigo_video, fps, (ancho, alto))
                    estado["grabando"] = True
                    print(f"Empezo a grabar: {nombre_archivo}")
                else:
                    # --- DETENER GRABACIÓN ---
                    estado["video_writer"].release()
                    estado["video_writer"] = None
                    estado["grabando"] = False
                    print("Grabacion detenida y guardada correctamente.")

    # Crear la ventana ANTES del bucle para vincularle el evento del raton
    nombre_ventana = "Grabacion con Fondo Virtual"
    cv2.namedWindow(nombre_ventana)
    cv2.setMouseCallback(nombre_ventana, manejar_click)

    print("Cámara encendida. Haz clic en el botón GRABAR para iniciar. Presiona 'q' para salir.")

    with vision.ImageSegmenter.create_from_options(opciones) as segmentador:
        frame_idx = 0

        # 4. Bucle principal de la camara.
        while cap.isOpened():
            exito, frame = cap.read()
            if not exito:
                continue

            frame_rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
            imagen_mp = mp.Image(image_format=mp.ImageFormat.SRGB, data=frame_rgb)

            timestamp_ms = int((frame_idx * 1000) / fps)
            resultado = segmentador.segment_for_video(imagen_mp, timestamp_ms)
            frame_idx += 1

            mascara_categorias = resultado.category_mask.numpy_view()
            if mascara_categorias.ndim == 3 and mascara_categorias.shape[-1] == 1:
                mascara_categorias = np.squeeze(mascara_categorias, axis=-1)

            condicion_persona = mascara_categorias > 0
            if condicion_persona.ndim == 2:
                condicion_persona = condicion_persona[..., None]

            # Esta es la imagen limpia con el fondo cambiado (lista para grabarse sin el boton)
            frame_limpio = np.where(condicion_persona, frame, imagen_fondo).astype(np.uint8)

            # Si estamos grabando, guardamos el frame LIMPIO (sin el dibujo del boton)
            if estado["grabando"] and estado["video_writer"] is not None:
                estado["video_writer"].write(frame_limpio)

            # --- DIBUJAR LA INTERFAZ (BOTON) SOBRE EL FRAME PARA MOSTRAR ---
            # Hacemos una copia para que el boton no se quede grabado en el video final
            frame_mostrar = frame_limpio.copy()
            bx, by, bw, bh = btn_rect
            
            if estado["grabando"]:
                # Boton rojo "DETENER"
                cv2.rectangle(frame_mostrar, (bx, by), (bx + bw, by + bh), (0, 0, 255), -1)
                cv2.putText(frame_mostrar, "DETENER", (bx + 15, by + 35), cv2.FONT_HERSHEY_SIMPLEX, 0.8, (255, 255, 255), 2)
                # Punto parpadeante de "Grabando"
                if int(time.time() * 2) % 2 == 0:  # Parpadea cada medio segundo
                    cv2.circle(frame_mostrar, (bx + bw + 20, by + 25), 10, (0, 0, 255), -1)
            else:
                # Boton verde "GRABAR"
                cv2.rectangle(frame_mostrar, (bx, by), (bx + bw, by + bh), (0, 200, 0), -1)
                cv2.putText(frame_mostrar, "GRABAR", (bx + 25, by + 35), cv2.FONT_HERSHEY_SIMPLEX, 0.8, (255, 255, 255), 2)

            # Mostrar la imagen con la interfaz
            cv2.imshow(nombre_ventana, frame_mostrar)

            if cv2.waitKey(1) & 0xFF == ord("q"):
                break

    # 5. Limpiar y cerrar todo correctamente.
    if estado["video_writer"] is not None:
        estado["video_writer"].release() # Guardar el video si el usuario cerro la app sin darle a detener
    
    cap.release()
    cv2.destroyAllWindows()
    print("Aplicación cerrada.")

if __name__ == "__main__":
    main()