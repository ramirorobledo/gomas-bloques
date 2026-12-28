# Gomas

Juegos para celular y tableta, solo o contra amigos: hasta 4 en Tetris, 10 en Bloques, 6 en Serpiente y 2 en Ajedrez.

**Jugar:** https://ramirorobledo.github.io/gomas-bloques/

1. Una persona toca **Invitar amigos** y manda la liga (o **Crear sala** y enseña el código QR).
2. Los demás abren la liga. Funciona igual en iPhone, iPad y Android.
3. Quien creó la sala toca **Empezar** y debe dejar la página abierta: su celular es el centro de la partida. En Serpiente cada celular mueve la suya, para que responda igual con mala red.

Hay cuatro juegos, y quien crea la sala elige cuál:

- **Tetris:** las piezas caen. Cada línea que limpias le sube una línea gris a un rival. Gana quien queda al final.
- **Bloques:** arrastras piezas a un tablero de 8×8 y limpias filas o columnas. A todos les tocan las mismas piezas. Se gana de tres formas: *más puntos*, jugando hasta que ya no quepan piezas, *más aguante*, donde sale quien ya no puede poner piezas o tarda más de 10 segundos, y gana el último que quede, o *combinado*, sin reloj, donde gana el último si ya rebasó a todos en puntos.
- **Serpiente:** todos en la misma arena. Comes, creces y sale quien choca con la orilla o con una serpiente. Gana la última que quede. Se dirige deslizando el dedo o con las flechas.
- **Ajedrez:** reglas completas, sin reloj. Se juega en sala, entre dos en el mismo aparato o contra la computadora en tres niveles. Las partidas sin sala se guardan al salir; en sala, si a alguien se le recarga la página, la partida sigue donde iba.

## Cómo está hecho

Página estática, sin instalación ni compilación. Los celulares se conectan directo entre sí (WebRTC); el servicio gratuito de PeerJS solo los presenta. Si una red no permite la conexión directa, los mensajes (apodos y tableros) pasan, cifrados con una clave que sale del código de la sala, por servicios públicos y gratuitos de MQTT; no es un canal para información privada.

- `js/engine.js`: reglas del juego
- `js/blast-engine.js`, `js/blast.js`: reglas y pantalla de Bloques (en el código, `blast`; Tetris es `clasico`)
- `js/snake-engine.js`, `js/snake.js`: reglas y pantalla de Serpiente
- `js/chess-engine.js`, `js/chess-ai.js`, `js/chess-worker.js`, `js/chess.js`: reglas, computadora y pantalla de Ajedrez
- `js/net.js`, `js/relay.js`: salas, conexión directa y respaldo
- `js/app.js`: pantallas y controles
- `js/draw.js`, `js/sound.js`: dibujo y sonido

Pruebas de las reglas: `npm test`.

Al publicar un cambio, sube el número de versión en `version.json`, `index.html` y los `?v=` de `js/`; así los celulares se actualizan solos.
