const path = require("path");

module.exports = {
  apps: [
    {
      name: "pulsechat-api",
      cwd: path.resolve(__dirname, ".."),
      script: "src/index.js",
      // Socket.IO userSocketMap and pendingCalls live in process memory, so stay on 1 fork instance.
      instances: 1,
      exec_mode: "fork",
      autorestart: true,
      watch: false,
      max_memory_restart: "450M",
      env: {
        NODE_ENV: "production",
        PORT: 5000,
      },
    },
  ],
};
