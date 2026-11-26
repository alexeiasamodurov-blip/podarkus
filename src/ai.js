import { mountAi } from './ai-ui.js';
import { mountDemo } from './demo-ui.js';
const demo = mountDemo({doc:document,endpoint:PODARKUS_AI_ENDPOINT,storage:sessionStorage});
window.podarkusAi = mountAi({
  doc: document, endpoint: PODARKUS_AI_ENDPOINT,
  getToken: async () => (await window.podarkusIdentity?.getToken()) || demo.getToken(),
  showResults: (data, answers, ai) => window.podarkusResults.show(data, answers, ai),
  localResults: answers => window.podarkusResults.local(answers)
});
