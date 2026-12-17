// Startup sequence, with its steps injected so the order and the failure path can be tested.
// Indexes (notably the unique key on Schedule) must exist before any request is accepted.
async function boot({ connect, createIndexes, listen, startJobs, exit = process.exit }) {
  try {
    await connect();
    await createIndexes();
    listen();
    startJobs();
  } catch (err) {
    console.error('Startup failed', err);
    exit(1);
  }
}

module.exports = { boot };
