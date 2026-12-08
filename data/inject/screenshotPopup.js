(function () {
    'use strict';

    // Run only in top-level frame to avoid duplicate popups and triggers
    if (window.top !== window.self) {
        return;
    }

    if (window.__stealthScreenshotPopupLoaded) {
        return;
    }
    window.__stealthScreenshotPopupLoaded = true;

    const OPACITY_STORAGE_KEY = 'screenshotPopupOpacity';
    const DEFAULT_OPACITY = 0.92;
    const MIN_WIDTH = 220;
    const MIN_HEIGHT = 140;

    let hostEl = null;
    let modalEl = null;
    let bodyEl = null;
    let statusBadgeEl = null;
    let opacitySliderEl = null;
    let copyBtnEl = null;
    let currentOpacity = DEFAULT_OPACITY;
    let lastResponseText = '';
    let isCapturing = false;
    let lastTriggerTime = 0;

    // Load saved opacity
    try {
        chrome.storage.local.get([OPACITY_STORAGE_KEY], (res) => {
            if (typeof res[OPACITY_STORAGE_KEY] === 'number') {
                currentOpacity = Math.min(1, Math.max(0.15, res[OPACITY_STORAGE_KEY]));
                if (modalEl) modalEl.style.opacity = String(currentOpacity);
                if (opacitySliderEl) opacitySliderEl.value = String(Math.round(currentOpacity * 100));
            }
        });
    } catch (e) {}

    function ensureModal() {
        if (modalEl && hostEl && hostEl.isConnected) {
            return modalEl;
        }

        hostEl = document.createElement('span');
        hostEl.style.cssText = 'all: initial; position: fixed; top: 0; left: 0; width: 0; height: 0; z-index: 2147483647; pointer-events: none;';

        // Closed shadow root so page scripts cannot inspect or query inside
        const shadow = hostEl.attachShadow({ mode: 'closed' });

        const style = document.createElement('style');
        style.textContent = `
            * { box-sizing: border-box; font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
            .modal {
                position: fixed;
                bottom: 16px;
                right: 16px;
                width: 320px;
                height: 240px;
                display: none;
                flex-direction: column;
                background: rgba(17, 19, 24, 0.96);
                color: #f1f5f9;
                border: 1px solid rgba(255, 255, 255, 0.14);
                border-radius: 10px;
                box-shadow: 0 8px 28px rgba(0, 0, 0, 0.45);
                backdrop-filter: blur(10px);
                -webkit-backdrop-filter: blur(10px);
                pointer-events: auto;
                overflow: hidden;
                user-select: text;
            }
            .header {
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 6px;
                padding: 6px 8px;
                background: rgba(255, 255, 255, 0.06);
                border-bottom: 1px solid rgba(255, 255, 255, 0.08);
                cursor: move;
                user-select: none;
                flex-shrink: 0;
            }
            .title-wrap {
                display: flex;
                align-items: center;
                gap: 6px;
                min-width: 0;
            }
            .dot {
                width: 7px;
                height: 7px;
                border-radius: 50%;
                background: #38bdf8;
                flex-shrink: 0;
            }
            .dot.ok { background: #4ade80; }
            .dot.err { background: #f87171; }
            .title {
                font-size: 11px;
                font-weight: 600;
                color: #e2e8f0;
                white-space: nowrap;
                overflow: hidden;
                text-overflow: ellipsis;
            }
            .controls {
                display: flex;
                align-items: center;
                gap: 6px;
                flex-shrink: 0;
            }
            .opacity-slider {
                width: 56px;
                height: 4px;
                accent-color: #38bdf8;
                cursor: pointer;
                margin: 0;
            }
            .btn {
                background: rgba(255, 255, 255, 0.08);
                color: #e2e8f0;
                border: 1px solid rgba(255, 255, 255, 0.1);
                border-radius: 5px;
                font-size: 11px;
                line-height: 1;
                padding: 3px 6px;
                cursor: pointer;
                user-select: none;
            }
            .btn:hover { background: rgba(255, 255, 255, 0.18); color: #ffffff; }
            .body {
                flex: 1;
                padding: 10px 12px;
                overflow-y: auto;
                overflow-x: hidden;
                font-size: 12.5px;
                line-height: 1.45;
                color: #f8fafc;
                word-break: break-word;
            }
            .body::-webkit-scrollbar { width: 5px; }
            .body::-webkit-scrollbar-thumb { background: rgba(255, 255, 255, 0.2); border-radius: 4px; }
            .loading {
                display: flex;
                align-items: center;
                gap: 8px;
                color: #94a3b8;
                font-size: 12px;
            }
            .spinner {
                width: 12px;
                height: 12px;
                border: 2px solid rgba(56, 189, 248, 0.25);
                border-top-color: #38bdf8;
                border-radius: 50%;
                animation: spin 0.8s linear infinite;
                flex-shrink: 0;
            }
            @keyframes spin { to { transform: rotate(360deg); } }
            .error-text { color: #fca5a5; }
            .text-block { white-space: pre-wrap; margin: 0 0 6px 0; }
            .code-block {
                background: rgba(0, 0, 0, 0.45);
                border: 1px solid rgba(255, 255, 255, 0.1);
                border-radius: 6px;
                padding: 8px;
                margin: 6px 0;
                overflow-x: auto;
                font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
                font-size: 11.5px;
                line-height: 1.4;
                color: #e2e8f0;
                white-space: pre;
            }
            .resize-handle {
                position: absolute;
                right: 0;
                bottom: 0;
                width: 14px;
                height: 14px;
                cursor: nwse-resize;
                background: linear-gradient(135deg, transparent 50%, rgba(255, 255, 255, 0.35) 50%);
                border-bottom-right-radius: 10px;
            }
        `;

        modalEl = document.createElement('div');
        modalEl.className = 'modal';
        modalEl.style.opacity = String(currentOpacity);

        // Isolate all pointer/key events inside modal from the host page
        ['mousedown', 'mouseup', 'click', 'dblclick', 'contextmenu', 'keydown', 'keyup', 'wheel'].forEach((evt) => {
            modalEl.addEventListener(evt, (e) => e.stopPropagation());
        });

        const header = document.createElement('div');
        header.className = 'header';

        const titleWrap = document.createElement('div');
        titleWrap.className = 'title-wrap';
        statusBadgeEl = document.createElement('span');
        statusBadgeEl.className = 'dot';
        const titleText = document.createElement('span');
        titleText.className = 'title';
        titleText.textContent = 'AI Vision';
        titleWrap.appendChild(statusBadgeEl);
        titleWrap.appendChild(titleText);

        const controls = document.createElement('div');
        controls.className = 'controls';

        opacitySliderEl = document.createElement('input');
        opacitySliderEl.type = 'range';
        opacitySliderEl.className = 'opacity-slider';
        opacitySliderEl.min = '15';
        opacitySliderEl.max = '100';
        opacitySliderEl.step = '5';
        opacitySliderEl.value = String(Math.round(currentOpacity * 100));
        opacitySliderEl.title = 'Transparency';
        opacitySliderEl.addEventListener('input', (e) => {
            currentOpacity = Number(e.target.value) / 100;
            modalEl.style.opacity = String(currentOpacity);
            try {
                chrome.storage.local.set({ [OPACITY_STORAGE_KEY]: currentOpacity });
            } catch (err) {}
        });

        copyBtnEl = document.createElement('button');
        copyBtnEl.className = 'btn';
        copyBtnEl.textContent = 'Copy';
        copyBtnEl.title = 'Copy response';
        copyBtnEl.addEventListener('mousedown', (e) => e.preventDefault());
        copyBtnEl.addEventListener('click', async () => {
            if (!lastResponseText) return;
            try {
                await navigator.clipboard.writeText(lastResponseText);
                copyBtnEl.textContent = 'Copied';
                setTimeout(() => { copyBtnEl.textContent = 'Copy'; }, 1500);
            } catch (err) {}
        });

        const closeBtn = document.createElement('button');
        closeBtn.className = 'btn';
        closeBtn.textContent = '×';
        closeBtn.title = 'Close';
        closeBtn.addEventListener('mousedown', (e) => e.preventDefault());
        closeBtn.addEventListener('click', () => {
            modalEl.style.display = 'none';
        });

        controls.appendChild(opacitySliderEl);
        controls.appendChild(copyBtnEl);
        controls.appendChild(closeBtn);
        header.appendChild(titleWrap);
        header.appendChild(controls);

        bodyEl = document.createElement('div');
        bodyEl.className = 'body';

        const resizeHandle = document.createElement('div');
        resizeHandle.className = 'resize-handle';
        resizeHandle.title = 'Resize';

        modalEl.appendChild(header);
        modalEl.appendChild(bodyEl);
        modalEl.appendChild(resizeHandle);

        shadow.appendChild(style);
        shadow.appendChild(modalEl);

        (document.documentElement || document.body).appendChild(hostEl);

        // Dragging logic (without stealing page focus)
        let dragging = false;
        let dragOffsetX = 0;
        let dragOffsetY = 0;

        header.addEventListener('mousedown', (e) => {
            if (e.target === opacitySliderEl || e.target === copyBtnEl || e.target === closeBtn) {
                return;
            }
            e.preventDefault();
            const rect = modalEl.getBoundingClientRect();
            dragging = true;
            dragOffsetX = e.clientX - rect.left;
            dragOffsetY = e.clientY - rect.top;
            modalEl.style.left = rect.left + 'px';
            modalEl.style.top = rect.top + 'px';
            modalEl.style.right = 'auto';
            modalEl.style.bottom = 'auto';
        });

        // Resizing logic
        let resizing = false;
        let startX = 0;
        let startY = 0;
        let startW = 0;
        let startH = 0;

        resizeHandle.addEventListener('mousedown', (e) => {
            e.preventDefault();
            e.stopPropagation();
            const rect = modalEl.getBoundingClientRect();
            resizing = true;
            startX = e.clientX;
            startY = e.clientY;
            startW = rect.width;
            startH = rect.height;
            modalEl.style.left = rect.left + 'px';
            modalEl.style.top = rect.top + 'px';
            modalEl.style.right = 'auto';
            modalEl.style.bottom = 'auto';
        });

        window.addEventListener('mousemove', (e) => {
            if (dragging) {
                const maxX = Math.max(0, window.innerWidth - modalEl.offsetWidth);
                const maxY = Math.max(0, window.innerHeight - modalEl.offsetHeight);
                const nextLeft = Math.min(Math.max(0, e.clientX - dragOffsetX), maxX);
                const nextTop = Math.min(Math.max(0, e.clientY - dragOffsetY), maxY);
                modalEl.style.left = nextLeft + 'px';
                modalEl.style.top = nextTop + 'px';
            } else if (resizing) {
                const maxW = Math.max(MIN_WIDTH, window.innerWidth - 24);
                const maxH = Math.max(MIN_HEIGHT, window.innerHeight - 24);
                const nextW = Math.min(maxW, Math.max(MIN_WIDTH, startW + (e.clientX - startX)));
                const nextH = Math.min(maxH, Math.max(MIN_HEIGHT, startH + (e.clientY - startY)));
                modalEl.style.width = nextW + 'px';
                modalEl.style.height = nextH + 'px';
            }
        }, true);

        window.addEventListener('mouseup', () => {
            dragging = false;
            resizing = false;
        }, true);

        return modalEl;
    }

    function showLoading() {
        const modal = ensureModal();
        statusBadgeEl.className = 'dot';
        lastResponseText = '';
        bodyEl.textContent = '';

        const wrap = document.createElement('div');
        wrap.className = 'loading';
        const spinner = document.createElement('span');
        spinner.className = 'spinner';
        const label = document.createElement('span');
        label.textContent = 'Analyzing screenshot...';
        wrap.appendChild(spinner);
        wrap.appendChild(label);
        bodyEl.appendChild(wrap);

        modal.style.visibility = 'visible';
        modal.style.display = 'flex';
    }

    function renderFormattedResponse(text) {
        bodyEl.textContent = '';
        const parts = text.split(/(```[\s\S]*?```)/g);
        parts.forEach((part) => {
            if (!part) return;
            if (part.startsWith('```') && part.endsWith('```')) {
                const code = part.replace(/^```[a-zA-Z0-9_-]*\n?/, '').replace(/\n?```$/, '');
                const pre = document.createElement('pre');
                pre.className = 'code-block';
                pre.textContent = code;
                bodyEl.appendChild(pre);
            } else {
                const trimmed = part.trim();
                if (trimmed) {
                    const div = document.createElement('div');
                    div.className = 'text-block';
                    div.textContent = trimmed;
                    bodyEl.appendChild(div);
                }
            }
        });
    }

    function showResult(success, textOrError) {
        const modal = ensureModal();
        modal.style.visibility = 'visible';
        modal.style.display = 'flex';

        if (success && textOrError) {
            statusBadgeEl.className = 'dot ok';
            lastResponseText = textOrError;
            renderFormattedResponse(textOrError);
        } else {
            statusBadgeEl.className = 'dot err';
            lastResponseText = '';
            bodyEl.textContent = '';
            const errDiv = document.createElement('div');
            errDiv.className = 'error-text text-block';
            errDiv.textContent = textOrError || 'Failed to get AI response.';
            bodyEl.appendChild(errDiv);
        }
    }

    // True while this content script belongs to the extension instance that is
    // still installed. `chrome.runtime.id` disappears once the extension reloads.
    function isExtensionContextAlive() {
        try {
            return Boolean(chrome && chrome.runtime && chrome.runtime.id);
        } catch (error) {
            return false;
        }
    }

    const STALE_CONTEXT_MESSAGE = 'The extension was reloaded. Please refresh this page, then try the AI screenshot again.';

    function triggerScreenshotAI() {
        const now = Date.now();
        if (isCapturing || now - lastTriggerTime < 800) {
            return;
        }
        isCapturing = true;
        lastTriggerTime = now;

        // Hide modal briefly so it is not captured in the screenshot
        if (modalEl && modalEl.style.display !== 'none') {
            modalEl.style.visibility = 'hidden';
        }

        requestAnimationFrame(() => {
            if (!isExtensionContextAlive()) {
                isCapturing = false;
                showResult(false, STALE_CONTEXT_MESSAGE);
                return;
            }

            try {
                chrome.runtime.sendMessage({ action: 'captureAndAskAI' }, (response) => {
                    isCapturing = false;
                    if (!isExtensionContextAlive()) {
                        showResult(false, STALE_CONTEXT_MESSAGE);
                        return;
                    }
                    if (chrome.runtime.lastError) {
                        showResult(false, chrome.runtime.lastError.message);
                    } else if (response && response.success === false && response.error) {
                        showResult(false, response.error);
                    }
                });
            } catch (err) {
                isCapturing = false;
                const invalidated = /context invalidated/i.test(err.message || '');
                showResult(false, invalidated
                    ? STALE_CONTEXT_MESSAGE
                    : (err.message || 'Failed to send capture request.'));
            }
        });
    }

    // Listen for Ctrl + Shift (without another key pressed in between)
    let ctrlShiftArmed = false;
    let otherKeyPressed = false;

    document.addEventListener('keydown', (e) => {
        if ((e.ctrlKey || e.metaKey) && e.shiftKey) {
            if (e.key === 'Control' || e.key === 'Shift' || e.key === 'Meta') {
                if (!ctrlShiftArmed) {
                    ctrlShiftArmed = true;
                    otherKeyPressed = false;
                }
            } else {
                otherKeyPressed = true;
            }
        } else if (ctrlShiftArmed) {
            otherKeyPressed = true;
        }
    }, true);

    document.addEventListener('keyup', (e) => {
        if (ctrlShiftArmed && !otherKeyPressed && (e.key === 'Shift' || e.key === 'Control' || e.key === 'Meta')) {
            ctrlShiftArmed = false;
            otherKeyPressed = false;
            triggerScreenshotAI();
            return;
        }
        if (!e.ctrlKey && !e.shiftKey && !e.metaKey) {
            ctrlShiftArmed = false;
            otherKeyPressed = false;
        }
    }, true);

    window.addEventListener('blur', () => {
        ctrlShiftArmed = false;
        otherKeyPressed = false;
    }, true);

    // Receive status and AI response from background worker
    try {
        if (chrome && chrome.runtime && chrome.runtime.onMessage) {
            chrome.runtime.onMessage.addListener((message) => {
                if (!message) return;
                if (message.action === 'screenshotAIStatus' && message.status === 'analyzing') {
                    showLoading();
                } else if (message.action === 'screenshotAIResult') {
                    isCapturing = false;
                    showResult(message.success, message.success ? message.response : message.error);
                }
            });
        }
    } catch (error) {
        // Extension reloaded: this instance can no longer receive messages
    }
})();
