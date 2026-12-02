// Set this to the https URL of your Node server if the static site is hosted
// somewhere else (for example Netlify). Leave it empty when server.js serves
// both the app and the API from the same origin.
//
// window.CLAVIS_API_URL can also be set in a <script> before app.js loads.
export const API_BASE = String(window.CLAVIS_API_URL || "").replace(/\/$/, "");
