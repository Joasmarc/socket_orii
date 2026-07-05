/**
 * ORII WebSocket Notification Server
 * 
 * Servidor Node.js con Socket.io para difundir notificaciones en tiempo real.
 * Recibe eventos del backend PHP via HTTP POST interno y los emite
 * a todos los clientes WebSocket conectados.
 * 
 * Solo accesible desde la red Docker interna (app_network).
 */

const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

// ────────────────────────────────────────────────────────────────
// 1.0 Configuración del servidor
// ────────────────────────────────────────────────────────────────

const PORT = 3001;
const INTERNAL_SECRET = process.env.WS_INTERNAL_SECRET || '';

if (!INTERNAL_SECRET) {
    console.warn('[WARN] WS_INTERNAL_SECRET is not set. Internal endpoint is unprotected.');
    // TODO(security): In production, enforce secret presence and fail closed.
}

const app = express();
app.use(express.json());

const server = http.createServer(app);

// ────────────────────────────────────────────────────────────────
// 2.0 Socket.io - Configuración con CORS restrictivo
// ────────────────────────────────────────────────────────────────

const io = new Server(server, {
    cors: {
        // Permitir solo el origen del frontend servido por Nginx
        origin: function (origin, callback) {
            // Permitir conexiones sin origen (mismas origin requests, Docker internal)
            if (!origin) {
                return callback(null, true);
            }
            // Aceptar cualquier origen que llegue via el reverse proxy Nginx
            // En producción, restringir a dominios específicos
            // TODO(security): Configurar lista blanca de orígenes permitidos en producción
            callback(null, true);
        },
        methods: ['GET', 'POST']
    },
    // Timeouts y configuración de transporte
    pingTimeout: 60000,
    pingInterval: 25000
});

// ────────────────────────────────────────────────────────────────
// 3.0 Socket.io - Gestión de conexiones
// ────────────────────────────────────────────────────────────────

io.on('connection', (socket) => {
    console.log('[Socket.io] Cliente conectado:', socket.id);

    socket.on('disconnect', (reason) => {
        console.log('[Socket.io] Cliente desconectado:', socket.id, '-', reason);
    });
});

// ────────────────────────────────────────────────────────────────
// 4.0 Endpoint interno HTTP - Recepción de eventos desde PHP
// ────────────────────────────────────────────────────────────────

/**
 * POST /emit
 * 
 * Recibe un evento desde el backend PHP y lo difunde a todos los
 * clientes WebSocket conectados.
 * 
 * Body esperado:
 * {
 *   "event": "nueva_oc",
 *   "data": {
 *     "order_id": 123,
 *     "user_name": "Oriana Salcedo",
 *     "created_at": "2026-06-10 12:30:00",
 *     "total_items": 5
 *   }
 * }
 * 
 * Headers:
 *   Authorization: Bearer <WS_INTERNAL_SECRET>
 */
app.post('/emit', (req, res) => {
    // 4.1 Validar token de autenticación interna
    if (INTERNAL_SECRET) {
        const authHeader = req.headers['authorization'] || '';
        const token = authHeader.replace(/^Bearer\s+/i, '');

        if (token !== INTERNAL_SECRET) {
            console.warn('[Security] Unauthorized /emit attempt from:', req.ip);
            return res.status(403).json({ error: 'Forbidden' });
        }
    }

    // 4.2 Validar cuerpo de la solicitud
    const { event, data } = req.body;
    if (!event || typeof event !== 'string') {
        return res.status(400).json({ error: 'Missing or invalid "event" field' });
    }

    // 4.3 Lista blanca de eventos permitidos
    const allowedEvents = ['nueva_oc', 'nuevo_despacho'];
    if (!allowedEvents.includes(event)) {
        return res.status(400).json({ error: 'Event not allowed: ' + event });
    }

    // 4.4 Emitir el evento a todos los clientes conectados
    io.emit(event, data || {});

    const clientCount = io.engine.clientsCount;
    console.log('[Emit] Event "' + event + '" sent to ' + clientCount + ' client(s)');

    return res.status(200).json({
        success: true,
        clients: clientCount
    });
});

// ────────────────────────────────────────────────────────────────
// 5.0 Health check endpoint
// ────────────────────────────────────────────────────────────────

app.get('/health', (req, res) => {
    res.status(200).json({
        status: 'ok',
        clients: io.engine.clientsCount,
        uptime: process.uptime()
    });
});

// ────────────────────────────────────────────────────────────────
// 6.0 Iniciar servidor
// ────────────────────────────────────────────────────────────────

server.listen(PORT, '0.0.0.0', () => {
    console.log('[Orii WebSocket] Server running on port ' + PORT);
    console.log('[Orii WebSocket] Internal secret: ' + (INTERNAL_SECRET ? 'CONFIGURED' : 'NOT SET'));
});
