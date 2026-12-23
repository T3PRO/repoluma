// pdf.js in Node warns at load time that it cannot draw (no canvas). The worker only reads text, so that one
// warning is dropped. Imported first by worker.mjs, so it runs before pdf.js loads.
const log = console.log.bind(console);
console.log = (...args) => { if (!/^Warning: Cannot polyfill/.test(String(args[0]))) log(...args); };
