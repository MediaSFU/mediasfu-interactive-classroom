import { createClassroomServer } from './app.mjs';

const port = Math.max(1, Math.min(65535, Number(process.env.PORT) || 8789));
const server = createClassroomServer();
server.listen(port, '127.0.0.1', () => {
  console.log(`MediaSFU interactive classroom backend listening on http://127.0.0.1:${port}`);
});
