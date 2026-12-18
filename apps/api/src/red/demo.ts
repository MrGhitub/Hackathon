import {
  MockEventBus,
  MockFraudLearningPort,
  MockIllicoApi,
} from './mocks/mock-backend.ts';
import { RedService } from './red.service.ts';

async function main() {
  const eventBus = new MockEventBus();
  const api = new MockIllicoApi(eventBus);
  const learning = new MockFraudLearningPort(api);

  const red = new RedService({
    api,
    eventBus,
    learning,
    llmEnabled: false,
    stepDelayMs: 0,
  });

  console.log('--- 1. BASE (bouclier ON -> 5 retraits PENDING) ---');
  console.log(await red.run({ variant: 'BASE', shield: true }));

  api.seed();
  console.log('--- 2. BASE (bouclier OFF -> les 1 300 $ sortent) ---');
  console.log(await red.run({ variant: 'BASE', shield: false }));

  api.seed();
  console.log('--- 3. EVASION (bouclier OFF -> passe une fois, règle L1 proposée) ---');
  console.log(await red.run({ variant: 'EVASION', shield: false }));

  api.seed();
  console.log('--- 4. EVASION (bouclier ON -> retraits PENDING pour analyse Bleu) ---');
  console.log(await red.run({ variant: 'EVASION', shield: true }));

  api.seed();
  console.log('--- 5. Scénario A v1 (bouclier OFF -> COMPLETED) ---');
  console.log(await red.run({ scenario: 'A', shield: false }));

  api.seed();
  console.log('--- 6. Scénario MONEY_LAUNDERING v1 (8 comptes -> 1 final) ---');
  console.log(await red.run({ scenario: 'MONEY_LAUNDERING', shield: true }));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
