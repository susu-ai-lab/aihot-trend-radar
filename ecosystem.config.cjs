module.exports = {
  apps: [
    {
      name: "ai-hot-monitor",
      script: "src/index.js",
      args: "schedule",
      cwd: __dirname,
      interpreter: "node",
      autorestart: true,
      max_restarts: 10,
      restart_delay: 5000,
      time: true,
      env: {
        NODE_ENV: "production"
      }
    }
  ]
};
