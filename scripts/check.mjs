import { createFalClient } from '@fal-ai/client';
if (!process.env.FAL_KEY) {
  console.error('Set FAL_KEY in your server environment first.');
  process.exit(1);
}
try {
  const client = createFalClient({retry: {maxRetries: 0}});
  await client.agent.models.listAgentModels({timeoutMs: 12000});
  console.log('Agent access confirmed. No generation requested.');
} catch (e) {
  const status = e.status ?? e.cause?.status ?? 0;
  const permission = /AGENT preset/i.test(e.message);
  console.error('Agent access not confirmed:', status || 'network or timeout', permission ? "AGENT preset required" : /account is locked/i.test(e.message) ? "Account is locked" : "");
  process.exitCode = 1;
}
