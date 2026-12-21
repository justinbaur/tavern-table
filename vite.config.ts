import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

// Content Security Policy for the production build. It limits what a hostile
// peer could make the page load even if a bug let bad data through:
// images only from Scryfall, network only to Scryfall's API, the PeerJS
// broker and (for the host's AI players) the Claude API or a model server on
// localhost, and no third-party or inline scripts. (WebRTC data channels are not
// covered by CSP, so peer traffic is unaffected.) Dev is left alone because
// Vite's HMR client needs inline scripts and its own websocket.
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  // React writes style attributes; the Cinzel font CSS comes from Google Fonts
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  'font-src https://fonts.gstatic.com',
  "img-src 'self' data: https://*.scryfall.io",
  // the AI player's model: the Claude API, or a model server on the host's own computer
  'connect-src https://api.scryfall.com https://0.peerjs.com wss://0.peerjs.com https://api.anthropic.com http://localhost:* http://127.0.0.1:*',
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

function csp(): Plugin {
  return {
    name: 'tavern-table-csp',
    apply: 'build',
    transformIndexHtml: (html) => html.replace('<head>', `<head>\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />`),
  };
}

// Relative base so the build works on GitHub Pages project sites (/<repo>/).
export default defineConfig({
  base: './',
  plugins: [react(), csp()],
});
