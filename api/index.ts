import express from 'express';
import apiRouter from '../src/server/routes/index.js';
import { applySecurityMiddleware } from '../src/server/middleware/securityMiddleware.js';
import { authMiddleware } from '../src/server/middleware/authMiddleware.js';

const app = express();

// Necessario em ambiente Serverless (Vercel) para identificar IP real atras do proxy
app.set('trust proxy', 1);

// Middlewares de seguranca (Helmet, CORS, Rate Limit)
applySecurityMiddleware(app);

app.use(express.json());

// Autenticacao JWT obrigatoria em todas as rotas /api protegidas
app.use(authMiddleware);

// Em ambiente Serverless, o Express pode ser importado diretamente.
// A rota raiz do Serverless Vercel já injeta a URI original.
// Montamos no /api para casar com as chamadas do frontend.
app.use('/api', apiRouter);

export default app;
