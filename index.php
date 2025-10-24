<!DOCTYPE html>
<html lang="uk">
<head>
  <meta charset="UTF-8">
  <title>Traccar Live Map</title>
  <link rel="stylesheet" href="https://unpkg.com/leaflet/dist/leaflet.css" />
  <style>
    html, body, #map {
      height: 100%;
      margin: 0;
      padding: 0;
    }
    .controls {
      position: absolute;
      top: 10px;
      right: 10px;
      z-index: 1000;
      background: white;
      padding: 10px;
      border-radius: 5px;
      box-shadow: 0 2px 10px rgba(0,0,0,0.3);
    }
    .controls button {
      display: block;
      margin: 5px 0;
      padding: 8px 12px;
      background: #007cff;
      color: white;
      border: none;
      border-radius: 3px;
      cursor: pointer;
    }
    .controls button:hover {
      background: #0056b3;
    }
    .status {
      margin-top: 10px;
      padding: 5px;
      font-size: 12px;
      border-radius: 3px;
    }
    .status.success { background: #d4edda; color: #155724; }
    .status.error { background: #f8d7da; color: #721c24; }
  </style>
</head>
<body>
  <div id="map"></div>
  
  <div class="controls">
    <button onclick="testConnection()">Проверить соединение</button>
    <button onclick="switchToBasicAuthMode()" style="background: #28a745;">🔄 Basic Auth режим</button>
    <button onclick="diagnoseAccount()">🔍 Диагностика аккаунта</button>
    <button onclick="createTestRequest()">🧪 Тестовый запрос</button>
    <button onclick="diagnoseCookieIssues()">🍪 Диагностика CORS</button>
    <button onclick="testBasicAuth()">Тест Basic Auth</button>
    <button onclick="startBasicAuthPolling()">Basic Auth Polling</button>
    <button onclick="diagnoseAPI()">Диагностика API</button>
    <button onclick="clearSessionAndRestart()" style="background: #dc3545;">Очистить сессию</button>
    <div id="status" class="status"></div>
  </div>

  <script src="https://unpkg.com/leaflet/dist/leaflet.js"></script>
  <script src="./script.js"></script>
</body>
</html>
