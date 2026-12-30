// Document 6 - putting the hiring site on any domain, for a client's web team.
//
// The same guide that Client domains > "Setup guide (PDF)" makes for one
// client, here for the example address https://www.example.com/careers.

import { allSnippets } from '../../frontend/src/lib/deploymentSnippets.js';
import { guideBlocks } from '../../backend/domain/deployments/setupGuide.js';

const example = {
  clientName: 'Example Company',
  publicUrl: 'https://www.example.com/careers',
  origin: 'https://www.example.com',
  basePath: '/careers',
  slug: 'careers',
};
const setup = { upstream: 'https://www.ai4recruit.com', apiOrigin: 'https://api-ai4recruit.onrender.com' };

export default {
  file: 'AI4RECRUIT_6_Domain_Setup_Guide.pdf',
  title: 'Setup guide for any domain',
  subtitle: 'How to put the recruitment site on your own domain, with any web server, CDN or hosting',
  audience: 'For the web team of the client. The address www.example.com/careers stands for yours',
  blocks: guideBlocks(example, { ...setup, rules: allSnippets(example, setup) }),
};
