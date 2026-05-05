const express = require('express');
const searchRoutes = require('./search');
const logsRoutes = require('./logs');

const dashboardRouter = express.Router();

dashboardRouter.use(searchRoutes);
dashboardRouter.use(logsRoutes);

module.exports = {
  dashboardRouter,
};
