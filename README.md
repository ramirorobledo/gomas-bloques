# Bloques

Juego de bloques para celular y tableta, solo o contra hasta tres personas más.

**Jugar:** https://ramirorobledo.github.io/gomas-bloques/

1. Una persona toca **Crear sala** y manda la invitación (o enseña el código QR).
2. Los demás abren la liga. Funciona igual en iPhone, iPad y Android.
3. Quien creó la sala toca **Empezar** y debe dejar la página abierta: su celular es el centro de la partida.

Limpiar dos o más líneas de un golpe le manda filas grises a un rival. Gana quien queda al final.

## Cómo está hecho

Página estática, sin instalación ni compilación. Los celulares se conectan directo entre sí (WebRTC); el servicio gratuito de PeerJS solo los presenta.

- `js/engine.js`: reglas del juego
- `js/net.js`: salas y conexión
- `js/app.js`: pantallas y controles
- `js/draw.js`, `js/sound.js`: dibujo y sonido

Pruebas de las reglas: `npm test`.
