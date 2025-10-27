// GPS Tracker для работы с сервером Traccar
// Автоматическое обновление позиций без перезагрузки страницы

// URL тестового сервера Traccar
const TRACCAR_URL = "https://demo4.traccar.org";
const POSITIONS_URL = `${TRACCAR_URL}/api/positions`;

// Данные для авторизации
let username = '';
let password = '';
let isAuthorized = false;

// === Настройка карты ===
const map = L.map("map").setView([50.45, 30.52], 6);
L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: "© OpenStreetMap"
}).addTo(map);

let markers = {}; // хранилище маркеров
let pollingInterval; // интервал для автоматического обновления

// === Функция для получения позиций с сервера Traccar ===
async function fetchPositions() {
    try {
        console.log("📡 Запрос позиций с сервера Traccar:", POSITIONS_URL);

        // Подготавливаем заголовки
        const headers = {
            'Content-Type': 'application/json',
        };

        // Добавляем Basic Authentication если есть логин и пароль
        if (username && password) {
            const auth = btoa(`${username}:${password}`);
            headers['Authorization'] = `Basic ${auth}`;
            console.log("🔐 Используем Basic Authentication");
        }

        const response = await fetch(POSITIONS_URL, {
            method: 'GET',
            headers: headers,
            mode: 'cors'
        });

        if (!response.ok) {
            if (response.status === 401) {
                console.log("🔐 Требуется авторизация");
                updateStatus("🔐 Неверный логин/пароль или требуется авторизация", true);
                isAuthorized = false;
                // Предлагаем ввести данные авторизации
                promptForCredentials();
                return [];
            }
            throw new Error(`HTTP ${response.status}: ${response.statusText}`);
        }

        const positions = await response.json();
        console.log("✅ Получено позиций:", positions.length);

        if (positions.length > 0) {
            updateMarkers(positions);
            updateStatus(`✅ Обновлено ${positions.length} позиций`);
        } else {
            updateStatus("⚠️ Нет доступных позиций");
        }

        return positions;
    } catch (error) {
        console.error("❌ Ошибка получения позиций:", error);
        updateStatus(`❌ Ошибка: ${error.message}`, true);
        return [];
    }
}

// === Обновление маркеров на карте ===
function updateMarkers(positions) {
    if (!Array.isArray(positions)) {
        console.warn("⚠️ Позиции не являются массивом:", positions);
        return;
    }

    let isFirstLoad = Object.keys(markers).length === 0;

    positions.forEach(pos => {
        // Поддерживаем разные форматы данных от Traccar
        const deviceId = pos.deviceId || pos.id || pos.device;
        const lat = pos.latitude || pos.lat;
        const lng = pos.longitude || pos.lng || pos.lon;
        const speed = pos.speed || 0;
        const time = pos.deviceTime || pos.fixTime || pos.time;

        if (!deviceId || lat === undefined || lng === undefined) {
            console.warn("⚠️ Неполные данные позиции:", pos);
            return;
        }

        if (!markers[deviceId]) {
            // Создаем новый маркер
            const marker = L.marker([lat, lng]).addTo(map);
            const popupContent = `
                <b>Устройство: ${deviceId}</b><br>
                Скорость: ${speed ? speed.toFixed(1) : '0'} км/ч<br>
                ${time ? `Время: ${new Date(time).toLocaleString()}` : ''}
            `;
            marker.bindPopup(popupContent);
            markers[deviceId] = marker;
            console.log(`📍 Добавлен новый маркер для устройства ${deviceId}`);
        } else {
            // Обновляем существующий маркер
            const marker = markers[deviceId];
            marker.setLatLng([lat, lng]);
            const popupContent = `
                <b>Устройство: ${deviceId}</b><br>
                Скорость: ${speed ? speed.toFixed(1) : '0'} км/ч<br>
                ${time ? `Время: ${new Date(time).toLocaleString()}` : ''}
            `;
            marker.setPopupContent(popupContent);
        }
    });

    // Центрируем карту на первом маркере при первой загрузке
    if (isFirstLoad && positions.length > 0) {
        const firstPos = positions[0];
        const lat = firstPos.latitude || firstPos.lat;
        const lng = firstPos.longitude || firstPos.lng || firstPos.lon;
        if (lat && lng) {
            map.setView([lat, lng], 12);
            console.log("🗺️ Карта центрирована на первой позиции");
        }
    }
}

// === Автоматическое обновление позиций ===
async function startPolling() {
    if (pollingInterval) {
        console.log("⏳ Polling уже запущен");
        return;
    }

    console.log("🔄 Запуск автоматического обновления позиций каждые 5 секунд");

    pollingInterval = setInterval(async () => {
        await fetchPositions();
    }, 5000);
}

function stopPolling() {
    if (pollingInterval) {
        clearInterval(pollingInterval);
        pollingInterval = null;
        console.log("⏹️ Polling остановлен");
        updateStatus("⏹️ Автоматическое обновление остановлено");
    }
}

// === Функция обновления статуса ===
function updateStatus(message, isError = false) {
    const statusEl = document.getElementById('status');
    if (statusEl) {
        statusEl.textContent = message;
        statusEl.className = `status ${isError ? 'error' : 'success'}`;
    }
    console.log(message);
}

// === Функции авторизации ===
function promptForCredentials() {
    const newUsername = prompt("Введите логин для Traccar:", username || "");
    if (newUsername === null) return false; // Пользователь отменил

    const newPassword = prompt("Введите пароль для Traccar:", "");
    if (newPassword === null) return false; // Пользователь отменил

    username = newUsername.trim();
    password = newPassword.trim();

    if (username && password) {
        updateStatus("🔐 Данные авторизации сохранены, проверяем доступ...");
        // Сразу проверяем авторизацию
        setTimeout(() => testConnection(), 500);
        return true;
    } else {
        updateStatus("❌ Логин и пароль не могут быть пустыми", true);
        return false;
    }
}

function clearCredentials() {
    username = '';
    password = '';
    isAuthorized = false;
    updateStatus("🔓 Данные авторизации очищены");
}

function showCurrentCredentials() {
    if (username) {
        alert(`Текущий логин: ${username}\nПароль: ${'*'.repeat(password.length)}`);
    } else {
        alert("Данные авторизации не установлены");
    }
}

// === Функции управления ===
async function testConnection() {
    updateStatus("🔍 Проверяем соединение с сервером Traccar...");
    await fetchPositions();
}

function forceStartPolling() {
    updateStatus("🔄 Принудительный запуск polling...");
    stopPolling();
    startPolling();
}

async function refreshPositions() {
    updateStatus("🔄 Обновление позиций...");
    await fetchPositions();
}

// === Запуск приложения ===
async function start() {
    console.log("🚀 Запуск GPS трекера...");
    updateStatus("🔄 Инициализация...");

    // Сначала пробуем получить позиции без авторизации
    // Если не удастся, автоматически предложим ввести данные
    await fetchPositions();

    // Если авторизация прошла успешно, запускаем автоматическое обновление
    if (isAuthorized || (await checkIfPositionsWork())) {
        startPolling();
    }
}

// Проверяем, работает ли получение позиций
async function checkIfPositionsWork() {
    try {
        const response = await fetch(POSITIONS_URL, {
            method: 'GET',
            headers: {
                'Content-Type': 'application/json',
            },
            mode: 'cors'
        });
        return response.ok;
    } catch (error) {
        return false;
    }
}

// Запускаем приложение при загрузке страницы
document.addEventListener('DOMContentLoaded', start);

// === Глобальные функции для использования в HTML ===
window.testConnection = testConnection;
window.forceStartPolling = forceStartPolling;
window.stopPolling = stopPolling;
window.refreshPositions = refreshPositions;
window.promptForCredentials = promptForCredentials;
window.clearCredentials = clearCredentials;
window.showCurrentCredentials = showCurrentCredentials;
