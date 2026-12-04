import './proj-trackit.js';
import './proj-aidev.js';
import './proj-cadence.js';
import './proj-itsaplan.js';
import './proj-ha.js';
import './proj-invoice.js';
import './proj-homeserver.js';
import { poll } from './projects-kit.js';

for (const source of ['trackit-stocks', 'trackit-cash', 'aidev', 'cadence', 'itsaplan', 'ha', 'invoice', 'homeserver']) {
  poll(source, source === 'aidev' ? 10_000 : 30_000);
}
