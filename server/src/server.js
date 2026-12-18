const mongoose = require('mongoose');
const config = require('./config');
const app = require('./app');
const Schedule = require('./models/Schedule');
const Incident = require('./models/Incident');
const { boot } = require('./boot');
const { escalateStale } = require('./services/escalation');

function startEscalationJob() {
  const thresholdMs = config.escalationMinutes * 60 * 1000;
  let running = false;

  setInterval(async () => {
    if (running) return; // previous run still going
    running = true;
    try {
      const count = await escalateStale(Date.now(), thresholdMs);
      if (count) console.log(`Escalated ${count} incident(s)`);
    } catch (err) {
      console.error('Escalation run failed', err);
    } finally {
      running = false;
    }
  }, config.escalationCheckSeconds * 1000);
}

boot({
  connect: () => mongoose.connect(config.mongoUri),
  createIndexes: () => Promise.all([Schedule.createIndexes(), Incident.createIndexes()]),
  listen: () => app.listen(config.port, () => console.log(`API listening on :${config.port}`)),
  startJobs: startEscalationJob,
});
