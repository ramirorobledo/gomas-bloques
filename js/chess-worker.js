// Piensa aparte, para que la pantalla no se trabe
import { think } from './chess-ai.js?v=24';
onmessage = (e) => { postMessage({ id: e.data.id, move: think(e.data.played, e.data.level) }); };
