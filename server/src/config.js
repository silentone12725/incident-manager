require('dotenv').config();

module.exports = {
  port: process.env.PORT || 4000,
  mongoUri: process.env.MONGO_URI || 'mongodb://localhost:27017/incident-manager',
  jwtSecret: process.env.JWT_SECRET || 'dev-secret',
  webhookApiKey: process.env.WEBHOOK_API_KEY || 'dev-webhook-key',
};
