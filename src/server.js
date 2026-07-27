import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { api } from './routes.js';

try { process.loadEnvFile(); } catch { /* .env is optional */ }

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const app = express();

app.use(express.json());
app.use('/api', api);
// no-cache: assets are served over LAN, and stale app.js after an update is
// far worse than the trivial cost of revalidating on every load.
app.use(express.static(path.join(root, 'public'), {
  setHeaders: (res) => res.setHeader('Cache-Control', 'no-cache'),
}));

const port = Number(process.env.PORT) || 3000;
app.listen(port, '0.0.0.0', () => {
  console.log(`ItineraryWatch running at http://localhost:${port} (LAN: http://<this-pc-ip>:${port})`);
});
