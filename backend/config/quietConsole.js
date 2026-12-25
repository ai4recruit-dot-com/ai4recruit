// Keeps the server's console quiet: console.log, info and debug print nothing.
// Warnings and errors still show. LOG_INFO=true in the environment brings the
// rest back, for example who downloaded what, or when a job started.
//
// Imported first by server.js, so it also covers what other files log on load.

for (const method of ['log', 'info', 'debug']) {
  const print = console[method].bind(console);
  console[method] = (...args) => { if (process.env.LOG_INFO === 'true') print(...args); };
}
