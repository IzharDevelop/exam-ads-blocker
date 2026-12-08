document.addEventListener('DOMContentLoaded', async function () {
    const aiProviderSelect = document.getElementById('ai-provider');
    const customEndpointGroup = document.getElementById('custom-endpoint-group');
    const customEndpointInput = document.getElementById('custom-endpoint');
    const apiKeyInput = document.getElementById('api-key');
    const modelSelect = document.getElementById('model-select');
    const modelNameInput = document.getElementById('model-name');
    const modelStatus = document.getElementById('model-status');
    const saveBtn = document.getElementById('save-btn');
    const saveStatus = document.getElementById('save-status');

    let savedModelName = '';
    let detectTimer = null;
    let latestRequestId = 0;

    // Accepts a base URL ("https://openrouter.ai/api/v1"), a full chat URL, or one that
    // already contains a version segment. Keeps OpenRouter/9Router style gateways working.
    function normalizeCustomEndpoint(endpoint, suffix = '/chat/completions') {
        let cleaned = (endpoint || '').trim().replace(/\/+$/, '');
        if (!cleaned) return '';
        if (/\/(chat\/completions|completions|messages)$/.test(cleaned)) {
            return cleaned.replace(/\/(chat\/completions|completions|messages)$/, suffix);
        }
        if (suffix === '/models' && /\/models$/.test(cleaned)) {
            return cleaned;
        }
        cleaned = cleaned.replace(/\/(v\d+)\/\1$/, '/$1');
        if (!/\/v\d+$/i.test(cleaned)) {
            cleaned = cleaned.replace(/\/(models|chat)$/i, '') + '/v1';
        }
        return cleaned + suffix;
    }

    // OpenRouter style ids are "vendor/model" and often end in ":free"
    const OPENROUTER_HOSTS = /(^|\.)(openrouter\.ai|9router\.[a-z]+)$/i;

    function isGatewayEndpoint(endpoint) {
        try {
            return OPENROUTER_HOSTS.test(new URL(endpoint).hostname);
        } catch (e) {
            return false;
        }
    }

    function toggleEndpointVisibility() {
        if (aiProviderSelect.value === 'custom') {
            customEndpointGroup.style.display = 'flex';
        } else {
            customEndpointGroup.style.display = 'none';
        }
    }

    function toggleManualModelInput() {
        if (modelSelect.value === '__manual__') {
            modelNameInput.style.display = 'block';
        } else {
            modelNameInput.style.display = 'none';
        }
    }

    function setModelStatus(text, type = '') {
        modelStatus.textContent = text;
        modelStatus.className = 'model-status' + (type ? ` ${type}` : '');
    }

    function populateModelSelect(models, preferredModel) {
        modelSelect.innerHTML = '';

        if (models.length === 0) {
            const emptyOpt = document.createElement('option');
            emptyOpt.value = '';
            emptyOpt.textContent = apiKeyInput.value.trim() ? 'No models detected (use manual)' : 'Enter API key first...';
            modelSelect.appendChild(emptyOpt);
        } else {
            models.forEach((m) => {
                const opt = document.createElement('option');
                opt.value = m.id;
                opt.textContent = m.label || m.id;
                modelSelect.appendChild(opt);
            });
        }

        const manualOpt = document.createElement('option');
        manualOpt.value = '__manual__';
        manualOpt.textContent = 'Manual input...';
        modelSelect.appendChild(manualOpt);

        if (preferredModel) {
            const exists = models.some((m) => m.id === preferredModel);
            if (exists) {
                modelSelect.value = preferredModel;
            } else if (models.length > 0) {
                // Saved model is no longer available in this API; switch to top available model
                modelSelect.value = models[0].id;
            } else {
                modelSelect.value = '__manual__';
                modelNameInput.value = preferredModel;
            }
        } else if (models.length > 0) {
            modelSelect.value = models[0].id;
        }

        toggleManualModelInput();
    }

    async function fetchAvailableModelsDirectly({ aiProvider, customEndpoint, apiKey }) {
        let url;
        let headers = {};

        switch (aiProvider) {
            case 'google':
                url = `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`;
                break;
            case 'openai':
                url = 'https://api.openai.com/v1/models';
                headers = { 'Authorization': `Bearer ${apiKey}` };
                break;
            case 'anthropic':
                url = 'https://api.anthropic.com/v1/models';
                headers = {
                    'x-api-key': apiKey,
                    'anthropic-version': '2023-06-01',
                    'anthropic-dangerous-direct-browser-access': 'true'
                };
                break;
            case 'deepseek':
                url = 'https://api.deepseek.com/v1/models';
                headers = { 'Authorization': `Bearer ${apiKey}` };
                break;
            case 'custom': {
                url = normalizeCustomEndpoint(customEndpoint, '/models');
                headers = {
                    'Authorization': `Bearer ${apiKey}`,
                    'HTTP-Referer': chrome.runtime.getURL(''),
                    'X-Title': 'NeoExamShield'
                };
                break;
            }
            default:
                throw new Error('Unsupported provider');
        }

        const response = await fetch(url, { method: 'GET', headers });
        if (!response.ok) {
            const errData = await response.json().catch(() => ({}));
            throw new Error(errData.error?.message || errData.message || `HTTP ${response.status}`);
        }

        const data = await response.json();
        let models = [];

        if (aiProvider === 'google' && Array.isArray(data.models)) {
            models = data.models
                .filter(m => !m.supportedGenerationMethods || m.supportedGenerationMethods.includes('generateContent'))
                .map(m => {
                    const id = (m.name || '').replace(/^models\//, '');
                    return {
                        id,
                        label: m.displayName ? `${m.displayName} (${id})` : id
                    };
                })
                .filter(m => m.id);

            models.sort((a, b) => {
                const score = (id) => {
                    if (/gemini-3\.5-flash/i.test(id)) return 0;
                    if (/gemini-3-flash/i.test(id)) return 1;
                    if (/gemini-3\.1-flash-lite/i.test(id)) return 2;
                    if (/gemini-3/i.test(id)) return 3;
                    if (/gemini-flash-latest/i.test(id)) return 4;
                    if (/gemini-2\.5/i.test(id)) return 5;
                    if (/gemini-/i.test(id)) return 6;
                    return 7;
                };
                return score(a.id) - score(b.id) || a.id.localeCompare(b.id);
            });
        } else if (Array.isArray(data.data)) {
            models = data.data
                .map(m => {
                    const name = m.display_name || m.name;
                    return {
                        id: m.id,
                        label: name ? `${name} (${m.id})` : m.id
                    };
                })
                .filter(m => m.id);

            if (aiProvider === 'custom' && isGatewayEndpoint(customEndpoint)) {
                // Free gateway models first, then paid ones, alphabetically inside each group
                models.sort((a, b) => {
                    const freeDiff = Number(!/:free$/.test(a.id)) - Number(!/:free$/.test(b.id));
                    return freeDiff || a.id.localeCompare(b.id);
                });
            }

            if (aiProvider === 'openai') {
                const chatModels = models.filter(m => /^(gpt-|o1|o3|o4|chatgpt-)/i.test(m.id));
                if (chatModels.length > 0) models = chatModels;
                models.sort((a, b) => a.id.localeCompare(b.id));
            }
        } else if (Array.isArray(data.models)) {
            models = data.models
                .map(m => typeof m === 'string' ? { id: m, label: m } : { id: m.id || m.name, label: m.name || m.id })
                .filter(m => m.id);
        }

        return models;
    }

    async function detectModels(preferredModel = '') {
        const apiKey = apiKeyInput.value.trim();
        const aiProvider = aiProviderSelect.value;
        const customEndpoint = customEndpointInput.value.trim();

        if (!apiKey) {
            populateModelSelect([], preferredModel);
            setModelStatus('Enter API key to auto-detect models');
            return;
        }

        if (aiProvider === 'custom' && !customEndpoint) {
            populateModelSelect([], preferredModel);
            setModelStatus('Enter custom endpoint URL to detect models');
            return;
        }

        const requestId = ++latestRequestId;
        setModelStatus('Detecting available models...');

        try {
            const models = await fetchAvailableModelsDirectly({ aiProvider, customEndpoint, apiKey });
            if (requestId !== latestRequestId) return;

            if (models.length > 0) {
                populateModelSelect(models, preferredModel);
                setModelStatus(`${models.length} models detected`, 'ok');

                // Auto-persist valid detected configuration so deprecated saved models don't linger
                const chosenModel = modelSelect.value === '__manual__'
                    ? modelNameInput.value.trim()
                    : modelSelect.value;
                if (chosenModel) {
                    savedModelName = chosenModel;
                    chrome.storage.local.set({
                        useCustomAPI: true,
                        aiProvider,
                        customEndpoint,
                        customAPIKey: apiKey,
                        customModelName: chosenModel
                    });
                }
            } else {
                populateModelSelect([], preferredModel);
                setModelStatus('No models found (use manual)', 'err');
            }
        } catch (err) {
            if (requestId !== latestRequestId) return;
            populateModelSelect([], preferredModel);
            if (aiProvider === 'custom') {
                // Keep the manual field usable: the endpoint may not expose /models
                modelSelect.value = '__manual__';
                if (preferredModel) modelNameInput.value = preferredModel;
                toggleManualModelInput();
            }
            setModelStatus(`Auto-detect failed: ${err.message}`, 'err');
        }
    }

    function scheduleDetectModels() {
        clearTimeout(detectTimer);
        detectTimer = setTimeout(() => {
            const currentSelection = modelSelect.value === '__manual__'
                ? modelNameInput.value.trim()
                : modelSelect.value || savedModelName;
            detectModels(currentSelection);
        }, 400);
    }

    document.querySelectorAll('.preset-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
            aiProviderSelect.value = 'custom';
            toggleEndpointVisibility();
            customEndpointInput.value = btn.dataset.endpoint;
            savedModelName = '';
            detectModels('');
        });
    });

    aiProviderSelect.addEventListener('change', () => {
        toggleEndpointVisibility();
        savedModelName = '';
        detectModels('');
    });

    apiKeyInput.addEventListener('input', scheduleDetectModels);
    apiKeyInput.addEventListener('change', scheduleDetectModels);
    customEndpointInput.addEventListener('input', () => {
        if (aiProviderSelect.value === 'custom') {
            scheduleDetectModels();
        }
    });

    modelSelect.addEventListener('change', () => {
        if (modelSelect.value === '__manual__') {
            modelNameInput.placeholder = aiProviderSelect.value === 'custom'
                ? 'e.g. meta/muse-ember-1.1:free'
                : 'e.g. gemini-3-flash-preview';
        }
        toggleManualModelInput();
    });

    // Load existing settings
    chrome.storage.local.get([
        'aiProvider',
        'customEndpoint',
        'customAPIKey',
        'customModelName'
    ], (result) => {
        if (result.aiProvider) aiProviderSelect.value = result.aiProvider;
        if (result.customEndpoint) customEndpointInput.value = result.customEndpoint;
        if (result.customAPIKey) apiKeyInput.value = result.customAPIKey;
        if (result.customModelName) {
            savedModelName = result.customModelName;
            modelNameInput.value = result.customModelName;
        }

        toggleEndpointVisibility();

        if (apiKeyInput.value.trim()) {
            detectModels(savedModelName);
        } else {
            populateModelSelect([], savedModelName);
        }
    });

    // Save settings
    saveBtn.addEventListener('click', () => {
        const selectedModel = modelSelect.value === '__manual__'
            ? modelNameInput.value.trim()
            : modelSelect.value;

        chrome.storage.local.set({
            useCustomAPI: true,
            aiProvider: aiProviderSelect.value,
            customEndpoint: customEndpointInput.value.trim(),
            customAPIKey: apiKeyInput.value.trim(),
            customModelName: selectedModel
        }, () => {
            savedModelName = selectedModel;
            saveStatus.style.display = 'block';
            setTimeout(() => {
                saveStatus.style.display = 'none';
            }, 2000);
        });
    });
});
