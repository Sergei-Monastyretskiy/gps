const TRACCAR_URL = "http://31.128.174.117:7815"; // твой сервер
const USERNAME = "s.monastyretskyi@dsns.gov.ua"; // заменишь на свой логин
const PASSWORD = "ULZr6D?@_h#zDV3";   // заменишь на свой пароль


// === Настройка карты ===
const map = L.map("map").setView([50.45, 30.52], 6);
L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: "© OpenStreetMap"
}).addTo(map);

let lastUsedTwoFaCode = null; // сохраняем последний код 2FA

let markers = {}; // хранилище маркеров


async function loginWithCode(twoFaCode) {
    try {
        console.log("🔐 Попытка авторизации...", {
            url: `${TRACCAR_URL}/api/session`,
            username: USERNAME,
            hasTwoFa: !!twoFaCode
        });

        const params = new URLSearchParams();
        params.append("email", USERNAME);
        params.append("password", PASSWORD);
        if (twoFaCode) params.append("code", twoFaCode);

        const res = await fetch(`${TRACCAR_URL}/api/session`, {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: params,
            credentials: "include"
        });

        console.log("📡 Ответ сервера:", {
            status: res.status,
            statusText: res.statusText,
            headers: Object.fromEntries(res.headers.entries())
        });

        if (!res.ok) {
            const text = await res.text();
            console.error("❌ Ошибка входа:", { status: res.status, response: text });
            alert(`Ошибка авторизации (${res.status}):\n${text}`);
            return false;
        }

        const userData = await res.text();
        console.log("✅ Авторизация успешна", userData);

        // Сохраняем код 2FA для повторных авторизаций
        if (twoFaCode) {
            lastUsedTwoFaCode = twoFaCode;
        }

        return true;
    } catch (e) {
        console.error("❌ Ошибка сети:", e);
        alert("Ошибка сети: " + e.message);
        return false;
    }
}

// === Проверка текущей сессии ===
async function checkSession() {
    try {
        console.log("🔍 Проверка текущей сессии...");
        const response = await fetch(`${TRACCAR_URL}/api/session`, {
            method: 'GET',
            credentials: 'include'
        });

        if (response.ok) {
            const user = await response.json();
            console.log("✅ Сессия активна:", user);
            return true;
        } else {
            console.log("❌ Сессия не активна:", response.status);
            return false;
        }
    } catch (error) {
        console.error("❌ Ошибка проверки сессии:", error);
        return false;
    }
}

async function start() {
    // Сначала проверяем, есть ли активная сессия
    const hasActiveSession = await checkSession();

    if (hasActiveSession) {
        console.log("✅ Используем существующую сессию");
        connectWebSocket();
        return;
    }

    // Если сессии нет, авторизуемся
    const code = prompt("Введите 6-значный код из Google Authenticator (или оставьте пустым, если 2FA не включена):");
    const ok = await loginWithCode(code && code.trim().length ? code.trim() : null);
    if (ok) {
        connectWebSocket();
    }
}

start();



// === Подключение к WebSocket ===
let wsReconnectAttempts = 0;
const maxWsReconnectAttempts = 3;

function connectWebSocket() {
    const wsUrl = `${TRACCAR_URL.replace(/^http/, 'ws')}/api/socket`;
    console.log("Попытка подключения к WebSocket:", wsUrl);

    const socket = new WebSocket(wsUrl);

    socket.onopen = () => {
        console.log("✅ WebSocket подключен");
        wsReconnectAttempts = 0; // сброс счетчика при успешном подключении
    };

    socket.onmessage = (e) => {
        try {
            const data = JSON.parse(e.data);
            if (data.positions) updateMarkers(data.positions);
        } catch (err) {
            console.error("Ошибка парсинга WebSocket данных:", err);
        }
    };

    socket.onerror = (error) => {
        console.error("❌ WebSocket ошибка:", error);
        // Если ошибка при первом подключении, сразу переключаемся на polling
        if (wsReconnectAttempts === 0) {
            console.log("❌ Первое подключение WebSocket не удалось, переключаемся на polling");
            setTimeout(() => {
                if (socket.readyState !== WebSocket.OPEN) {
                    wsReconnectAttempts = maxWsReconnectAttempts; // прекращаем попытки
                    startPolling();
                }
            }, 1000);
        }
    };

    socket.onclose = (event) => {
        console.log("WebSocket закрыт:", event.code, event.reason);
        wsReconnectAttempts++;

        if (wsReconnectAttempts < maxWsReconnectAttempts) {
            console.log(`Переподключение WebSocket через 5 сек (попытка ${wsReconnectAttempts}/${maxWsReconnectAttempts})`);
            setTimeout(connectWebSocket, 5000);
        } else {
            console.log("❌ WebSocket недоступен, переключаемся на polling");
            startPolling();
        }
    };
}

// === Альтернативный метод: периодический опрос ===
let pollingInterval;

async function startPolling() {
    // Предотвращаем множественный запуск
    if (pollingInterval) {
        console.log("⏳ Polling уже запущен");
        return;
    }

    console.log("🔄 Запуск polling для получения данных о позициях");

    const poll = async () => {
        try {
            // Убираем проблемные заголовки для избежания CORS ошибок
            const response = await fetch(`${TRACCAR_URL}/api/positions`, {
                method: 'GET',
                credentials: 'include'
            });

            console.log("📡 Ответ на запрос позиций:", {
                status: response.status,
                statusText: response.statusText
            });

            if (response.ok) {
                const positions = await response.json();
                updateMarkers(positions);
                console.log(`📍 Получено ${positions.length} позиций`);
                updateStatus(`✅ Получено ${positions.length} позиций`);
            } else if (response.status === 401) {
                console.error("❌ Сессия истекла (401), требуется повторная авторизация");
                stopPolling();
                // Попытка повторной авторизации (только если не выполняется уже)
                if (!isReauthorizing) {
                    await reauthorize();
                }
            } else {
                console.error("Ошибка получения позиций:", response.status);
                updateStatus(`❌ Ошибка получения позиций: ${response.status}`, true);
            }
        } catch (error) {
            console.error("Ошибка polling:", error);
            updateStatus(`❌ Ошибка polling: ${error.message}`, true);
        }
    };

    // Первый запрос сразу
    await poll();

    // Затем каждые 5 секунд (только если polling не был остановлен)
    if (!pollingInterval) {
        pollingInterval = setInterval(poll, 5000);
    }
}

// === Повторная авторизация ===
let isReauthorizing = false; // флаг для предотвращения множественных попыток

async function reauthorize() {
    if (isReauthorizing) {
        console.log("⏳ Переавторизация уже выполняется, ожидаем...");
        return;
    }

    isReauthorizing = true;
    console.log("🔄 Попытка повторной авторизации...");

    try {
        // Сначала пробуем с последним использованным кодом 2FA
        let success = false;
        if (lastUsedTwoFaCode) {
            console.log("Используем сохраненный код 2FA...");
            success = await loginWithCode(lastUsedTwoFaCode);
        }

        // Если не сработал или его нет, пробуем без кода
        if (!success) {
            console.log("Пробуем авторизацию без 2FA...");
            success = await loginWithCode(null);
        }

        // Если все еще не удалось, спрашиваем новый код
        if (!success) {
            const code = prompt("Сессия истекла. Введите актуальный код 2FA для повторной авторизации:");
            if (code && code.trim().length) {
                success = await loginWithCode(code.trim());
            }
        }

        if (success) {
            console.log("✅ Повторная авторизация успешна, проверяем доступ к позициям...");

            // Проверяем сразу, работает ли доступ к позициям
            setTimeout(async () => {
                try {
                    const testResponse = await fetch(`${TRACCAR_URL}/api/positions`, {
                        method: 'GET',
                        credentials: 'include'
                    });

                    if (testResponse.ok) {
                        console.log("✅ Доступ к позициям восстановлен, запускаем polling");
                        startPolling();
                    } else {
                        console.error("❌ Доступ к позициям все еще недоступен:", testResponse.status);
                        updateStatus("❌ Авторизация прошла, но доступ к позициям заблокирован", true);
                    }
                } catch (error) {
                    console.error("❌ Ошибка при проверке доступа:", error);
                    updateStatus("❌ Ошибка при проверке доступа к позициям", true);
                }
                isReauthorizing = false;
            }, 2000); // увеличили задержку до 2 секунд
        } else {
            console.error("❌ Не удалось повторно авторизоваться");
            updateStatus("❌ Не удалось повторно авторизоваться", true);
            isReauthorizing = false;
        }
    } catch (error) {
        console.error("❌ Ошибка при переавторизации:", error);
        isReauthorizing = false;
    }
}

// === Принудительная очистка сессии ===
async function clearSessionAndRestart() {
    console.log("🔄 Принудительная очистка сессии...");

    try {
        // Удаляем текущую сессию
        await fetch(`${TRACCAR_URL}/api/session`, {
            method: 'DELETE',
            credentials: 'include'
        });
    } catch (e) {
        console.log("Ошибка при удалении сессии (это нормально):", e.message);
    }

    // Очищаем сохраненный код
    lastUsedTwoFaCode = null;

    // Останавливаем polling
    stopPolling();

    // Перезапускаем авторизацию
    const code = prompt("Принудительная повторная авторизация. Введите актуальный код 2FA:");
    if (code && code.trim().length) {
        const success = await loginWithCode(code.trim());
        if (success) {
            updateStatus("✅ Принудительная авторизация успешна");
            setTimeout(() => startPolling(), 1000);
        } else {
            updateStatus("❌ Принудительная авторизация не удалась", true);
        }
    }
}

function stopPolling() {
    if (pollingInterval) {
        clearInterval(pollingInterval);
        pollingInterval = null;
    }
}

// === Обновление маркеров без мерцания ===
function updateMarkers(positions) {
    positions.forEach(pos => {
        const { deviceId, latitude, longitude, speed } = pos;

        if (!markers[deviceId]) {
            const marker = L.marker([latitude, longitude]).addTo(map);
            marker.bindPopup(`ID: ${deviceId}<br>Швидкість: ${speed.toFixed(1)} км/год`);
            markers[deviceId] = marker;
        } else {
            const marker = markers[deviceId];
            const current = marker.getLatLng();

            // Плавное смещение без "мигания"
            const smoothLat = current.lat + (latitude - current.lat) * 0.2;
            const smoothLng = current.lng + (longitude - current.lng) * 0.2;
            marker.setLatLng([smoothLat, smoothLng]);
            marker.setPopupContent(`ID: ${deviceId}<br>Швидкість: ${speed.toFixed(1)} км/год`);
        }
    });
}

// === Функции управления для отладки ===
function updateStatus(message, isError = false) {
    const statusEl = document.getElementById('status');
    if (statusEl) {
        statusEl.textContent = message;
        statusEl.className = `status ${isError ? 'error' : 'success'}`;
    }
    console.log(message);
}

async function testConnection() {
    updateStatus("Проверяем соединение...");
    try {
        const response = await fetch(`${TRACCAR_URL}/api/session`, {
            method: 'GET',
            credentials: 'include'
        });

        if (response.ok) {
            const user = await response.json();
            updateStatus(`✅ Соединение OK. Пользователь: ${user.name}`);
        } else {
            updateStatus(`❌ Ошибка соединения: ${response.status}`, true);
        }
    } catch (error) {
        updateStatus(`❌ Сетевая ошибка: ${error.message}`, true);
    }
}

function forceStartPolling() {
    updateStatus("Принудительный запуск polling...");
    stopPolling(); // сначала останавливаем, если уже запущен
    startPolling();
}

async function testPositions() {
    updateStatus("Тестируем получение позиций...");
    try {
        const response = await fetch(`${TRACCAR_URL}/api/positions`, {
            method: 'GET',
            credentials: 'include'
        });

        if (response.ok) {
            const positions = await response.json();
            updateStatus(`✅ Получено ${positions.length} позиций`);
            console.log("Позиции:", positions);
            if (positions.length > 0) {
                updateMarkers(positions);
                // Центрируем карту на первой позиции
                const firstPos = positions[0];
                map.setView([firstPos.latitude, firstPos.longitude], 12);
            }
        } else {
            updateStatus(`❌ Ошибка получения позиций: ${response.status}`, true);
        }
    } catch (error) {
        updateStatus(`❌ Ошибка сети: ${error.message}`, true);
    }
}

async function testFullFlow() {
    updateStatus("Выполняем полный тест авторизации и доступа...");

    try {
        // 1. Проверяем текущую сессию
        const sessionCheck = await fetch(`${TRACCAR_URL}/api/session`, {
            method: 'GET',
            credentials: 'include'
        });

        console.log("1. Проверка сессии:", sessionCheck.status);

        // 2. Если сессии нет, авторизуемся
        if (!sessionCheck.ok) {
            updateStatus("Сессия недействительна, требуется авторизация...");
            const code = prompt("Введите актуальный код 2FA для теста:");
            if (!code) {
                updateStatus("❌ Тест отменен", true);
                return;
            }

            const authResult = await loginWithCode(code.trim());
            if (!authResult) {
                updateStatus("❌ Авторизация не удалась", true);
                return;
            }
        }

        // 3. Ждем немного
        updateStatus("Ожидаем стабилизации сессии...");
        await new Promise(resolve => setTimeout(resolve, 2000));

        // 4. Тестируем доступ к позициям
        const positionsTest = await fetch(`${TRACCAR_URL}/api/positions`, {
            method: 'GET',
            credentials: 'include'
        });

        console.log("2. Тест позиций:", positionsTest.status);

        if (positionsTest.ok) {
            const positions = await positionsTest.json();
            updateStatus(`✅ Полный тест успешен! Получено ${positions.length} позиций`);

            if (positions.length > 0) {
                updateMarkers(positions);
                map.setView([positions[0].latitude, positions[0].longitude], 12);
            }
        } else {
            updateStatus(`❌ Тест позиций неудачен: ${positionsTest.status}`, true);
        }

    } catch (error) {
        updateStatus(`❌ Ошибка полного теста: ${error.message}`, true);
    }
}

// === Диагностика API ===
async function diagnoseAPI() {
    updateStatus("Диагностика API endpoints...");

    const endpoints = [
        '/api/session',
        '/api/server',
        '/api/devices',
        '/api/positions',
        '/api/users',
        '/api/geofences',
        '/api/reports/summary',
        '/api/permissions'
    ];

    for (const endpoint of endpoints) {
        try {
            const response = await fetch(`${TRACCAR_URL}${endpoint}`, {
                method: 'GET',
                credentials: 'include'
            });

            console.log(`📊 ${endpoint}: ${response.status} ${response.statusText}`);

            if (response.ok) {
                const data = await response.json();
                console.log(`✅ ${endpoint} данные:`, data);

                // Особая обработка для некоторых endpoints
                if (endpoint === '/api/devices' && Array.isArray(data)) {
                    console.log(`📱 Найдено устройств: ${data.length}`);
                    if (data.length > 0) {
                        console.log(`🆔 ID первого устройства: ${data[0].id}`);
                        // Пробуем получить позиции для конкретного устройства
                        await testDevicePositions(data[0].id);
                    }
                }
            } else {
                console.log(`❌ ${endpoint}: ${response.status} ${response.statusText}`);
            }
        } catch (error) {
            console.log(`❌ ${endpoint} ошибка:`, error.message);
        }
    }

    updateStatus("Диагностика завершена, проверьте консоль");
}

// === Тест позиций для конкретного устройства ===
async function testDevicePositions(deviceId) {
    console.log(`🔍 Тестируем позиции для устройства ${deviceId}...`);

    const variations = [
        `/api/positions?deviceId=${deviceId}`,
        `/api/positions?deviceId=${deviceId}&from=2024-01-01T00:00:00.000Z&to=2025-12-31T23:59:59.999Z`,
        `/api/reports/route?deviceId=${deviceId}&from=2024-01-01T00:00:00.000Z&to=2025-12-31T23:59:59.999Z`,
        `/api/devices/${deviceId}/positions`
    ];

    for (const url of variations) {
        try {
            const response = await fetch(`${TRACCAR_URL}${url}`, {
                method: 'GET',
                credentials: 'include'
            });

            console.log(`📍 ${url}: ${response.status} ${response.statusText}`);

            if (response.ok) {
                const data = await response.json();
                console.log(`✅ Позиции через ${url}:`, data);

                if (Array.isArray(data) && data.length > 0) {
                    console.log(`🎯 НАЙДЕНЫ ПОЗИЦИИ! Количество: ${data.length}`);
                    updateStatus(`✅ Найдены позиции через альтернативный API: ${data.length}`);
                    updateMarkers(data);
                    return true;
                }
            }
        } catch (error) {
            console.log(`❌ ${url} ошибка:`, error.message);
        }
    }

    return false;
}

// === Альтернативный способ получения позиций ===
async function tryAlternativePositions() {
    updateStatus("Пробуем альтернативные способы получения позиций...");

    // Сначала получаем список устройств
    try {
        const devicesResponse = await fetch(`${TRACCAR_URL}/api/devices`, {
            method: 'GET',
            credentials: 'include'
        });

        if (devicesResponse.ok) {
            const devices = await devicesResponse.json();
            console.log("📱 Устройства:", devices);
            updateStatus(`✅ Найдено ${devices.length} устройств`);

            if (devices.length > 0) {
                // Пробуем получить позиции для конкретного устройства
                const deviceId = devices[0].id;
                const posResponse = await fetch(`${TRACCAR_URL}/api/positions?deviceId=${deviceId}`, {
                    method: 'GET',
                    credentials: 'include'
                });

                console.log(`📍 Позиции для устройства ${deviceId}:`, posResponse.status);

                if (posResponse.ok) {
                    const positions = await posResponse.json();
                    console.log("Позиции:", positions);
                    updateStatus(`✅ Получены позиции через альтернативный метод: ${positions.length}`);
                    if (positions.length > 0) {
                        updateMarkers(positions);
                    }
                } else {
                    updateStatus(`❌ Альтернативный метод тоже дает ${posResponse.status}`, true);
                }
            }
        } else {
            updateStatus(`❌ Не удается получить список устройств: ${devicesResponse.status}`, true);
        }
    } catch (error) {
        updateStatus(`❌ Ошибка альтернативного метода: ${error.message}`, true);
    }
}

// === Тест с Basic Authentication ===
async function testBasicAuth() {
    updateStatus("Тестируем Basic Authentication...");

    const code = prompt("Введите актуальный код 2FA для Basic Auth:");
    if (!code) {
        updateStatus("❌ Отменено", true);
        return false;
    }

    const variants = [
        {
            name: "Basic без 2FA",
            auth: btoa(`${USERNAME}:${PASSWORD}`),
            url: "/api/positions"
        },
        {
            name: "Basic с 2FA в пароле (через двоеточие)",
            auth: btoa(`${USERNAME}:${PASSWORD}:${code.trim()}`),
            url: "/api/positions"
        },
        {
            name: "Basic с 2FA в пароле (слитно)",
            auth: btoa(`${USERNAME}:${PASSWORD}${code.trim()}`),
            url: "/api/positions"
        },
        {
            name: "Basic с 2FA в URL параметре",
            auth: btoa(`${USERNAME}:${PASSWORD}`),
            url: `/api/positions?code=${code.trim()}`
        },
        {
            name: "Basic с 2FA в URL параметре (totp)",
            auth: btoa(`${USERNAME}:${PASSWORD}`),
            url: `/api/positions?totp=${code.trim()}`
        },
        {
            name: "Basic с 2FA в URL параметре (otp)",
            auth: btoa(`${USERNAME}:${PASSWORD}`),
            url: `/api/positions?otp=${code.trim()}`
        },
        {
            name: "Basic с username как email+код",
            auth: btoa(`${USERNAME}:${code.trim()}:${PASSWORD}`),
            url: "/api/positions"
        }
    ];

    for (const variant of variants) {
        try {
            console.log(`� Пробуем: ${variant.name}`);

            const headers = {
                'Authorization': `Basic ${variant.auth}`
            };

            const response = await fetch(`${TRACCAR_URL}${variant.url}`, {
                method: 'GET',
                headers: headers
            });

            console.log(`🔐 ${variant.name}: ${response.status} ${response.statusText}`);

            if (response.ok) {
                const positions = await response.json();
                updateStatus(`✅ ${variant.name} работает! Получено ${positions.length} позиций`);
                console.log("✅ Найден рабочий метод Basic Auth:", variant.name);
                console.log("Позиции:", positions);

                if (positions.length > 0) {
                    updateMarkers(positions);
                    map.setView([positions[0].latitude, positions[0].longitude], 12);
                }

                // Сохраняем рабочий вариант
                window.workingBasicAuth = {
                    auth: variant.auth,
                    url: variant.url.includes('?') ? variant.url.split('?')[1] : '',
                    method: variant.name
                };

                return true;
            } else if (response.status !== 401) {
                // Если не 401, то это другая ошибка - стоит посмотреть
                console.log(`⚠️ ${variant.name}: неожиданный статус ${response.status}`);
            }
        } catch (error) {
            console.log(`❌ ${variant.name} ошибка:`, error.message);
        }
    }

    updateStatus(`❌ Все варианты Basic Auth не работают`, true);
    console.log("❌ Попробовали все варианты Basic Auth - ни один не работает");
    console.log("💡 Возможно, аккаунт заблокирован или сервер не поддерживает API доступ для этого пользователя");

    return false;
}

// === Polling с Basic Auth ===
async function startBasicAuthPolling() {
    updateStatus("Запуск polling с Basic Authentication...");
    stopPolling(); // останавливаем обычный polling

    // Используем сохраненные данные авторизации
    const savedAuth = window.workingBasicAuth;
    if (!savedAuth) {
        updateStatus("❌ Нет сохраненных данных Basic Auth. Сначала запустите тест Basic Auth", true);
        return;
    }

    console.log(`🔄 Используем метод: ${savedAuth.method}`);

    const poll = async () => {
        try {
            const url = savedAuth.url ? `/api/positions?${savedAuth.url}` : '/api/positions';

            const response = await fetch(`${TRACCAR_URL}${url}`, {
                method: 'GET',
                headers: {
                    'Authorization': `Basic ${savedAuth.auth}`
                }
            });

            if (response.ok) {
                const positions = await response.json();
                updateMarkers(positions);
                console.log(`📍 Basic Auth (${savedAuth.method}): получено ${positions.length} позиций`);
                updateStatus(`✅ Basic Auth: получено ${positions.length} позиций`);
            } else if (response.status === 401) {
                // Авторизация устарела
                console.error("Basic Auth устарел");
                stopPolling();
                updateStatus("❌ Basic Auth устарел, требуется повторная настройка", true);

                // Предлагаем переавторизацию
                const retry = confirm("Basic Auth код устарел. Хотите переустановить Basic Auth?");
                if (retry) {
                    // Очищаем старые данные и запускаем повторную настройку
                    window.workingBasicAuth = null;
                    setTimeout(() => switchToBasicAuthMode(), 1000);
                }
            } else {
                console.error("Basic Auth polling ошибка:", response.status);
                updateStatus(`❌ Basic Auth polling ошибка: ${response.status}`, true);
            }
        } catch (error) {
            console.error("Basic Auth polling сетевая ошибка:", error);
            updateStatus(`❌ Basic Auth polling: ${error.message}`, true);
        }
    };

    // Первый запрос сразу
    await poll();

    // Затем каждые 5 секунд
    pollingInterval = setInterval(poll, 5000);
}

// === Проверка прав доступа ===
async function checkUserPermissions() {
    updateStatus("Проверяем права доступа пользователя...");

    try {
        // Получаем информацию о текущем пользователе
        const userResponse = await fetch(`${TRACCAR_URL}/api/session`, {
            method: 'GET',
            credentials: 'include'
        });

        if (userResponse.ok) {
            const user = await userResponse.json();
            console.log("👤 Информация о пользователе:", user);

            // Проверяем права
            const permissionsResponse = await fetch(`${TRACCAR_URL}/api/permissions`, {
                method: 'GET',
                credentials: 'include'
            });

            if (permissionsResponse.ok) {
                const permissions = await permissionsResponse.json();
                console.log("🔐 Права доступа:", permissions);
                updateStatus(`✅ Права проверены: администратор=${user.administrator}`);
            } else {
                console.log("❌ Не удалось получить права:", permissionsResponse.status);
            }

            // Проверяем, есть ли ограничения на устройства
            if (user.deviceLimit !== -1) {
                console.log(`⚠️ Ограничение на устройства: ${user.deviceLimit}`);
            }

            // Проверяем различные флаги
            const restrictions = [];
            if (user.readonly) restrictions.push("readonly");
            if (user.deviceReadonly) restrictions.push("deviceReadonly");
            if (user.limitCommands) restrictions.push("limitCommands");
            if (user.disableReports) restrictions.push("disableReports");

            if (restrictions.length > 0) {
                console.log("⚠️ Активные ограничения:", restrictions);
                updateStatus(`⚠️ Найдены ограничения: ${restrictions.join(', ')}`, true);
            }

        } else {
            updateStatus("❌ Не удалось получить информацию о пользователе", true);
        }
    } catch (error) {
        updateStatus(`❌ Ошибка проверки прав: ${error.message}`, true);
    }
}

// === Прямой запрос к последним позициям ===
async function getLatestPositions() {
    updateStatus("Пробуем получить последние позиции разными способами...");

    const now = new Date();
    const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000);

    const methods = [
        {
            name: "Все позиции",
            url: "/api/positions"
        },
        {
            name: "Позиции за последние 24 часа",
            url: `/api/positions?from=${yesterday.toISOString()}&to=${now.toISOString()}`
        },
        {
            name: "Отчет маршрутов",
            url: `/api/reports/route?from=${yesterday.toISOString()}&to=${now.toISOString()}`
        },
        {
            name: "Последние события",
            url: "/api/reports/events?type=allEvents"
        }
    ];

    for (const method of methods) {
        try {
            console.log(`🔍 Пробуем: ${method.name}`);
            const response = await fetch(`${TRACCAR_URL}${method.url}`, {
                method: 'GET',
                credentials: 'include'
            });

            console.log(`📊 ${method.name}: ${response.status} ${response.statusText}`);

            if (response.ok) {
                const data = await response.json();
                console.log(`✅ ${method.name} данные:`, data);

                if (Array.isArray(data) && data.length > 0) {
                    updateStatus(`✅ Успех через '${method.name}': ${data.length} записей`);

                    // Если это позиции, показываем их на карте
                    if (data[0].latitude && data[0].longitude) {
                        updateMarkers(data);
                        return true;
                    }
                }
            }
        } catch (error) {
            console.log(`❌ ${method.name} ошибка:`, error.message);
        }
    }

    updateStatus("❌ Ни один метод не дал результата", true);
    return false;
}

// === Тест с токенами/ключами ===
async function testTokenAuth() {
    updateStatus("Пробуем альтернативные методы аутентификации...");

    // Попробуем получить токен через авторизацию
    try {
        const code = prompt("Введите код 2FA для получения токена:");
        if (!code) {
            updateStatus("❌ Отменено", true);
            return;
        }

        // Попробуем создать новую сессию и сразу запросить токен
        const params = new URLSearchParams();
        params.append("email", USERNAME);
        params.append("password", PASSWORD);
        params.append("code", code.trim());

        const authResponse = await fetch(`${TRACCAR_URL}/api/session`, {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: params,
            credentials: "include"
        });

        console.log("🔐 Попытка авторизации для токена:", authResponse.status);

        if (authResponse.ok) {
            const userData = await authResponse.json();
            console.log("✅ Пользователь авторизован:", userData);

            // Проверяем куки после авторизации
            console.log("🍪 Все куки:", document.cookie);

            // Пробуем сразу же запрос позиций с теми же куками
            const immediateTest = await fetch(`${TRACCAR_URL}/api/positions`, {
                method: 'GET',
                credentials: 'include'
            });

            console.log("📍 Немедленный тест позиций:", immediateTest.status);

            if (immediateTest.ok) {
                const positions = await immediateTest.json();
                updateStatus(`✅ Сессия работает! Получено ${positions.length} позиций`);
                updateMarkers(positions);

                // Запускаем обычный polling
                startPolling();
                return true;
            } else {
                updateStatus(`❌ Сессия не работает для позиций: ${immediateTest.status}`, true);
            }
        } else {
            updateStatus(`❌ Не удалось авторизоваться: ${authResponse.status}`, true);
        }

    } catch (error) {
        updateStatus(`❌ Ошибка тестирования токена: ${error.message}`, true);
    }

    return false;
}

// === Проверка состояния аутентификации ===
async function checkAuthState() {
    updateStatus("Проверяем состояние аутентификации...");

    console.log("🍪 Текущие куки:", document.cookie);

    // Проверяем различные способы проверки сессии
    const methods = [
        { name: "GET /api/session", method: "GET", url: "/api/session" },
        { name: "POST /api/session (пустой)", method: "POST", url: "/api/session" },
        { name: "GET /api/me", method: "GET", url: "/api/me" },
        { name: "GET /api/server", method: "GET", url: "/api/server" }
    ];

    for (const test of methods) {
        try {
            const response = await fetch(`${TRACCAR_URL}${test.url}`, {
                method: test.method,
                credentials: 'include',
                headers: test.method === 'POST' ? { "Content-Type": "application/x-www-form-urlencoded" } : {}
            });

            console.log(`📊 ${test.name}: ${response.status} ${response.statusText}`);

            if (response.ok) {
                const data = await response.json();
                console.log(`✅ ${test.name} данные:`, data);
            }
        } catch (error) {
            console.log(`❌ ${test.name} ошибка:`, error.message);
        }
    }

    updateStatus("Проверка состояния завершена");
}

// === Форсированная авторизация с немедленным тестом ===
async function forceAuthAndTest() {
    updateStatus("Форсированная авторизация с немедленным тестом...");

    const code = prompt("Введите актуальный код 2FA:");
    if (!code) {
        updateStatus("❌ Отменено", true);
        return;
    }

    try {
        // Очищаем все куки
        document.cookie.split(";").forEach(function (c) {
            document.cookie = c.replace(/^ +/, "").replace(/=.*/, "=;expires=" + new Date().toUTCString() + ";path=/");
        });

        console.log("🧹 Куки очищены");

        // Авторизуемся заново
        const params = new URLSearchParams();
        params.append("email", USERNAME);
        params.append("password", PASSWORD);
        params.append("code", code.trim());

        const authResponse = await fetch(`${TRACCAR_URL}/api/session`, {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: params,
            credentials: "include"
        });

        if (authResponse.ok) {
            console.log("✅ Авторизация успешна");
            console.log("🍪 Новые куки:", document.cookie);

            // Ждем немного
            await new Promise(resolve => setTimeout(resolve, 1000));

            // Тестируем разные endpoints подряд
            const tests = ["/api/session", "/api/devices", "/api/positions"];

            for (const endpoint of tests) {
                const testResponse = await fetch(`${TRACCAR_URL}${endpoint}`, {
                    method: 'GET',
                    credentials: 'include'
                });

                console.log(`📊 ${endpoint}: ${testResponse.status}`);

                if (testResponse.ok && endpoint === "/api/positions") {
                    const positions = await testResponse.json();
                    updateStatus(`✅ Форсированная авторизация работает! Позиций: ${positions.length}`);
                    updateMarkers(positions);
                    startPolling();
                    return true;
                }
            }

            updateStatus("❌ Авторизация прошла, но API все равно недоступно", true);
        } else {
            updateStatus(`❌ Форсированная авторизация не удалась: ${authResponse.status}`, true);
        }

    } catch (error) {
        updateStatus(`❌ Ошибка форсированной авторизации: ${error.message}`, true);
    }

    return false;
}

// === Переключение на Basic Auth режим ===
async function switchToBasicAuthMode() {
    updateStatus("Переключение на режим Basic Authentication...");

    // Останавливаем все текущие процессы
    stopPolling();

    // Тестируем Basic Auth
    const basicAuthWorks = await testBasicAuth();

    if (basicAuthWorks) {
        updateStatus("✅ Basic Auth подтвержден, запускаем постоянный polling");
        // Запускаем Basic Auth polling
        setTimeout(() => startBasicAuthPolling(), 1000);

        // Отключаем автоматический запуск сессионной авторизации
        console.log("📢 Приложение переключено в режим Basic Auth");
        console.log("📢 Сессионная авторизация отключена");

        return true;
    } else {
        updateStatus("❌ Не удалось настроить Basic Auth", true);
        return false;
    }
}

// === Диагностика CORS и cookies ===
async function diagnoseCookieIssues() {
    updateStatus("Диагностика проблем с cookies и CORS...");

    console.log("🔍 Диагностика cookies и CORS:");
    console.log("🌐 Текущий домен:", window.location.origin);
    console.log("🎯 Traccar домен:", TRACCAR_URL);
    console.log("🍪 Поддержка cookies:", navigator.cookieEnabled);
    console.log("🔒 Secure context:", window.isSecureContext);

    // Проверяем, является ли это cross-origin запросом
    const traccarOrigin = new URL(TRACCAR_URL).origin;
    const currentOrigin = window.location.origin;
    const isCrossOrigin = traccarOrigin !== currentOrigin;

    console.log("🌍 Cross-origin запрос:", isCrossOrigin);
    console.log("📍 Текущий origin:", currentOrigin);
    console.log("📍 Traccar origin:", traccarOrigin);

    // Пробуем установить тестовые cookies
    document.cookie = "test=1; path=/";
    document.cookie = "test2=2; path=/; SameSite=None; Secure";

    console.log("🧪 Тестовые cookies:", document.cookie);

    // Рекомендации
    if (isCrossOrigin) {
        console.log("⚠️ ПРОБЛЕМА: Cross-origin запросы могут блокировать cookies");
        console.log("💡 РЕШЕНИЕ 1: Используйте Basic Authentication");
        console.log("💡 РЕШЕНИЕ 2: Настройте Traccar для работы с CORS");
        console.log("💡 РЕШЕНИЕ 3: Разместите приложение на том же домене что и Traccar");

        updateStatus("⚠️ Найдена проблема cross-origin cookies. Рекомендуется Basic Auth", true);
    } else {
        console.log("✅ Same-origin запросы, cookies должны работать");
        updateStatus("✅ Same-origin запросы, проблема может быть в настройках сервера", false);
    }
}

// === Диагностика аккаунта ===
async function diagnoseAccount() {
    updateStatus("Диагностика состояния аккаунта...");

    console.log("🔍 Проверяем состояние аккаунта:");
    console.log("👤 Username:", USERNAME);
    console.log("🔐 Password length:", PASSWORD.length);

    // Проверяем базовый доступ к серверу
    try {
        const serverResponse = await fetch(`${TRACCAR_URL}/api/server`);
        if (serverResponse.ok) {
            const serverInfo = await serverResponse.json();
            console.log("✅ Сервер доступен:", serverInfo);
            console.log("🌐 Версия Traccar:", serverInfo.version || "неизвестно");
            console.log("🔒 Регистрация:", serverInfo.registration ? "разрешена" : "запрещена");
        } else {
            console.log("❌ Сервер недоступен:", serverResponse.status);
            updateStatus("❌ Сервер Traccar недоступен", true);
            return;
        }
    } catch (error) {
        console.log("❌ Ошибка подключения к серверу:", error.message);
        updateStatus("❌ Не удается подключиться к серверу", true);
        return;
    }

    // Проверяем авторизацию без 2FA
    console.log("🔍 Проверяем базовую авторизацию (без 2FA)...");

    try {
        const basicAuth = btoa(`${USERNAME}:${PASSWORD}`);
        const authResponse = await fetch(`${TRACCAR_URL}/api/session`, {
            method: 'GET',
            headers: {
                'Authorization': `Basic ${basicAuth}`
            }
        });

        console.log("📊 Базовая авторизация:", authResponse.status, authResponse.statusText);

        if (authResponse.status === 401) {
            console.log("⚠️ Базовая авторизация не работает - требуется 2FA");
        } else if (authResponse.status === 403) {
            console.log("⚠️ Доступ запрещен - возможно аккаунт заблокирован");
            updateStatus("⚠️ Аккаунт может быть заблокирован (403)", true);
        } else if (authResponse.ok) {
            console.log("✅ Базовая авторизация работает!");
            const userData = await authResponse.json();
            console.log("👤 Данные пользователя:", userData);
            updateStatus("✅ Базовая авторизация работает, 2FA не требуется для API");
        }
    } catch (error) {
        console.log("❌ Ошибка при проверке авторизации:", error.message);
    }

    // Рекомендации
    console.log("💡 Рекомендации:");
    console.log("1. Проверьте правильность логина и пароля");
    console.log("2. Убедитесь что аккаунт не заблокирован в Traccar");
    console.log("3. Проверьте настройки API в конфигурации Traccar");
    console.log("4. Возможно, этот аккаунт не имеет доступа к API");

    updateStatus("Диагностика аккаунта завершена, проверьте консоль");
}

// === Создание тестового запроса ===
async function createTestRequest() {
    updateStatus("Создаем детальный тестовый запрос...");

    const code = prompt("Введите последний рабочий код 2FA:");
    if (!code) {
        updateStatus("❌ Отменено", true);
        return;
    }

    // Подробный запрос с максимальной информацией
    try {
        const params = new URLSearchParams();
        params.append("email", USERNAME);
        params.append("password", PASSWORD);
        params.append("code", code.trim());

        console.log("🔍 Детальный анализ запроса авторизации:");
        console.log("📤 URL:", `${TRACCAR_URL}/api/session`);
        console.log("📤 Method: POST");
        console.log("📤 Content-Type: application/x-www-form-urlencoded");
        console.log("📤 Body:", params.toString());
        console.log("📤 Credentials: include");

        const startTime = Date.now();

        const response = await fetch(`${TRACCAR_URL}/api/session`, {
            method: "POST",
            headers: {
                "Content-Type": "application/x-www-form-urlencoded",
                "User-Agent": "GPS-Tracker-Web-App/1.0"
            },
            body: params,
            credentials: "include"
        });

        const endTime = Date.now();

        console.log("📥 Ответ сервера:");
        console.log("⏱️ Время ответа:", endTime - startTime, "мс");
        console.log("📊 Status:", response.status, response.statusText);
        console.log("📋 Headers:", Object.fromEntries(response.headers.entries()));

        const responseText = await response.text();
        console.log("📄 Body:", responseText);

        if (response.ok) {
            updateStatus("✅ Авторизация успешна, но проблема в API доступе");

            // Сразу тестируем API
            setTimeout(async () => {
                const apiTest = await fetch(`${TRACCAR_URL}/api/positions`, {
                    method: 'GET',
                    credentials: 'include'
                });
                console.log("📍 Тест API позиций сразу после авторизации:", apiTest.status);
            }, 100);

        } else {
            updateStatus(`❌ Авторизация не удалась: ${response.status}`, true);
        }

    } catch (error) {
        console.log("❌ Ошибка тестового запроса:", error);
        updateStatus(`❌ Ошибка: ${error.message}`, true);
    }
}


