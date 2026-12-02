import { createServer } from './server.js';

const port = Number(process.env.PORT ?? 4000);

createServer().listen(port, () => {
  console.log(`LeadZam CRM running at http://localhost:${port}`);
  console.log('Demo logins are listed in README.md (password: Demo@1234)');
});
