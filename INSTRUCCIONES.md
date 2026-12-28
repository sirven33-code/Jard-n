# Donde florece el infinito — versión independiente

Este paquete contiene únicamente el planeta de flores y los módulos compartidos del motor que necesita. No incluye los otros planetas del proyecto original.

## Cómo iniciarlo en Windows

1. Extrae **Jardin_Infinito_Independiente.zip** en una carpeta.
2. Instala Node.js LTS si tu equipo todavía no lo tiene.
3. Abre `INICIAR-JARDIN.bat`.
4. Se abrirá el navegador con el jardín. Mantén abierta la ventana negra del servidor mientras juegas.

No abras `index.html` con doble clic: el mundo carga datos JSON, texturas y audio mediante un servidor local.

## Controles

- **W, A, S, D:** caminar.
- **Ratón:** girar la cámara. Haz clic dentro del mundo para capturar el ratón.
- **Rueda:** acercar o alejar la cámara.
- **Shift:** correr.
- **Espacio:** saltar.
- **E:** interactuar con objetos y hablar con el cuidador.
- En pantalla táctil aparecen joystick y botones.

## Qué incluye

- Terreno transitable, vegetación, senderos, arcos y faroles.
- Diez especies de flores, con distintas densidades de detalle.
- Ciclo de día, tarde y noche; viento, nubes, polen, pétalos y luciérnagas.
- Mapa del jardín.
- Cuidador de las flores con retrato, expresiones, animaciones, diálogo y voz sintetizada.
- Misión de la Flor luminosa y recompensa Flor eterna.
- Música propia del jardín.
- Motor de movimiento, cámara, colisiones, interacción, HUD, diálogos, NPC y ambiente.

## Estructura principal

- `motor/aventura/jardin.js`: generación del terreno, las flores y el mapa.
- `motor/aventura/paisajes-jardin.js`: estructuras y composición del escenario.
- `motor/aventura/detalles-jardin.js`: detalles decorativos y guía de luciérnagas.
- `motor/aventura/aventura.js`: misión, objetos, diálogo y HUD del planeta.
- `motor/`: motor compartido de movimiento, cámara, físicas, NPC y diálogo.
- `galaxia/ambiente/`: sistema de ciclo ambiental, iluminación y audio.

## Requisitos

- Windows 10/11 (el archivo `.bat` está preparado para Windows).
- Node.js LTS.
- Navegador moderno con WebGL habilitado (Chrome o Edge recomendado).

El servidor solo escucha en `127.0.0.1`; no publica el juego en Internet.
