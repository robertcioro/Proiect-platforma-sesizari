import { createApp } from './app.js';
import { loadConfig } from './config.js';

const config = loadConfig(process.env);
const app = await createApp(config);
app.enableShutdownHooks();
await app.listen(config.port, config.host);
console.log(`API pornit pe http://${config.host}:${config.port}`);
