const btnGrabar = document.getElementById('btn-grabar');
const videoElement = document.getElementById('video-original');
const canvasElement = document.getElementById('vista-previa');
const canvasCtx = canvasElement.getContext('2d');
const IMAGEN_BOTON_INICIAR = 'assets/icono.png';
const IMAGEN_BOTON_DETENER = 'assets/btn_detener.jpg';
const SALIDA_ANCHO = 2160;
const SALIDA_ALTO = 3840;

btnGrabar.src = IMAGEN_BOTON_INICIAR;

let mediaRecorder;
let fragmentosGrabados = [];
let flujoCamara;
let procesadorCamara; // Para MediaPipe
let flujoLienzo;
let deteniendoGrabacion = false;

// --- CONFIGURAR EL FONDO ---
const imagenFondo = new Image();
imagenFondo.crossOrigin = 'anonymous';
// Usa una imagen local para evitar errores de CORS al grabar el canvas varias veces.
imagenFondo.src = 'fondo1.jpg';

// --- CONFIGURAR LA IA DE RECORTADO (Selfie Segmentation) ---
const selfieSegmentation = new SelfieSegmentation({locateFile: (file) => {
  return `https://cdn.jsdelivr.net/npm/@mediapipe/selfie_segmentation/${file}`;
}});

selfieSegmentation.setOptions({ modelSelection: 1 }); // 1 es más rápido, 0 es más preciso

// Esta función se ejecuta por cada fotograma (60 veces por segundo)
selfieSegmentation.onResults((resultados) => {
    // 1. Fijar la resolucion final del lienzo a 2160x3840.
    if (canvasElement.width !== SALIDA_ANCHO || canvasElement.height !== SALIDA_ALTO) {
        canvasElement.width = SALIDA_ANCHO;
        canvasElement.height = SALIDA_ALTO;
    }

    canvasCtx.save();
    canvasCtx.clearRect(0, 0, canvasElement.width, canvasElement.height);

    // 2. Dibujar la "máscara" (tu silueta)
    dibujarCover(resultados.segmentationMask, canvasCtx, canvasElement.width, canvasElement.height);

    // 3. Dibujarte a ti SOLO donde está la máscara
    canvasCtx.globalCompositeOperation = 'source-in';
    dibujarCover(resultados.image, canvasCtx, canvasElement.width, canvasElement.height);

    // 4. Dibujar el fondo detrás de ti
    canvasCtx.globalCompositeOperation = 'destination-over';
    dibujarCover(imagenFondo, canvasCtx, canvasElement.width, canvasElement.height);
    
    canvasCtx.restore();
});

function dibujarCover(fuente, ctx, anchoDestino, altoDestino) {
    const dimensiones = obtenerDimensionesFuente(fuente);
    if (!dimensiones) {
        ctx.fillStyle = '#000000';
        ctx.fillRect(0, 0, anchoDestino, altoDestino);
        return;
    }

    // Mantiene proporcion y rellena el destino sin deformar (estilo cover).
    const escala = Math.max(anchoDestino / dimensiones.ancho, altoDestino / dimensiones.alto);
    const anchoRecorte = anchoDestino / escala;
    const altoRecorte = altoDestino / escala;
    const recorteX = (dimensiones.ancho - anchoRecorte) / 2;
    const recorteY = (dimensiones.alto - altoRecorte) / 2;

    ctx.drawImage(
        fuente,
        recorteX,
        recorteY,
        anchoRecorte,
        altoRecorte,
        0,
        0,
        anchoDestino,
        altoDestino
    );
}

function obtenerDimensionesFuente(fuente) {
    if (!fuente) {
        return null;
    }

    const ancho = fuente.videoWidth || fuente.naturalWidth || fuente.width;
    const alto = fuente.videoHeight || fuente.naturalHeight || fuente.height;

    if (!ancho || !alto) {
        return null;
    }

    return { ancho, alto };
}


// --- LÓGICA DE LOS BOTONES Y GRABACIÓN ---
btnGrabar.addEventListener('click', async () => {
    await manejarAccionBoton();
});

btnGrabar.addEventListener('keydown', async (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        await manejarAccionBoton();
    }
});

async function manejarAccionBoton() {
    if (deteniendoGrabacion) {
        return;
    }

    if (mediaRecorder && mediaRecorder.state === 'recording') {
        detenerGrabacion();
    } else {
        await iniciarGrabacion();
    }
}

async function iniciarGrabacion() {
    try {
        limpiarRecursos();
        fragmentosGrabados = [];

        // 1. Encender cámara y micrófono
        flujoCamara = await navigator.mediaDevices.getUserMedia({
            video: { width: 1280, height: 720 }, // 720p es ideal para que la IA no se trabe
            audio: true 
        });

        videoElement.srcObject = flujoCamara;
        await esperarVideoListo(videoElement);
        canvasElement.style.display = 'block';

        // 2. Iniciar el procesador de MediaPipe para alimentar la IA
        procesadorCamara = new Camera(videoElement, {
            onFrame: async () => {
                await selfieSegmentation.send({image: videoElement});
            },
            width: 1280,
            height: 720
        });
        procesadorCamara.start();

        // 3. Preparar la grabación (Unir Canvas + Micrófono)
        // Capturamos el lienzo a 30 FPS para asegurar fluidez de guardado
        flujoLienzo = canvasElement.captureStream(30); 
        
        // Extraemos el micrófono del flujo original y se lo pegamos al video del lienzo
        const pistasAudio = flujoCamara.getAudioTracks();
        if (pistasAudio.length > 0) {
            flujoLienzo.addTrack(pistasAudio[0]);
        }

        // 4. Iniciar MediaRecorder con el flujo combinado
        const opciones = obtenerOpcionesMediaRecorder();
        mediaRecorder = new MediaRecorder(flujoLienzo, opciones);

        mediaRecorder.ondataavailable = (evento) => {
            if (evento.data.size > 0) fragmentosGrabados.push(evento.data);
        };

        mediaRecorder.onstop = () => {
            procesarDescarga();
            limpiarRecursos();
            deteniendoGrabacion = false;
            btnGrabar.classList.remove('bloqueado');
            btnGrabar.setAttribute('aria-label', 'Iniciar grabacion');
        };
        mediaRecorder.start();

        btnGrabar.classList.add('grabando');
        btnGrabar.src = IMAGEN_BOTON_DETENER;
        btnGrabar.setAttribute('aria-label', 'Detener grabacion');

    } catch (error) {
        console.error("Error al iniciar:", error);
        alert(`No se pudo acceder a la camara o iniciar la IA. ${error.message || ''}`);
        limpiarRecursos();
    }
}

function detenerGrabacion() {
    if (!mediaRecorder || mediaRecorder.state !== 'recording') {
        limpiarRecursos();
        return;
    }

    deteniendoGrabacion = true;
    btnGrabar.classList.add('bloqueado');
    mediaRecorder.requestData();
    mediaRecorder.stop();
}

function procesarDescarga() {
    const blob = new Blob(fragmentosGrabados, { type: 'video/webm' });
    fragmentosGrabados = []; 
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.style.display = 'none';
    a.href = url;
    a.download = 'grabacion_fondo_virtual.webm';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
    }, 100);
}

function limpiarRecursos() {
    if (procesadorCamara) {
        procesadorCamara.stop();
    }

    if (flujoCamara) {
        flujoCamara.getTracks().forEach((track) => track.stop());
    }

    if (flujoLienzo) {
        flujoLienzo.getTracks().forEach((track) => track.stop());
    }

    videoElement.srcObject = null;
    canvasCtx.clearRect(0, 0, canvasElement.width, canvasElement.height);
    canvasElement.style.display = 'none';
    btnGrabar.classList.remove('grabando');
    btnGrabar.classList.remove('bloqueado');
    btnGrabar.src = IMAGEN_BOTON_INICIAR;
    btnGrabar.setAttribute('aria-label', 'Iniciar grabacion');

    mediaRecorder = null;
    procesadorCamara = null;
    flujoCamara = null;
    flujoLienzo = null;
}

function obtenerOpcionesMediaRecorder() {
    const tiposMime = [
        'video/webm; codecs=vp9,opus',
        'video/webm; codecs=vp8,opus',
        'video/webm'
    ];

    const mimeType = tiposMime.find((tipo) => MediaRecorder.isTypeSupported(tipo));
    return mimeType ? { mimeType } : {};
}

async function esperarVideoListo(video) {
    if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
        await video.play();
        return;
    }

    await new Promise((resolve) => {
        video.onloadedmetadata = resolve;
    });
    await video.play();
}