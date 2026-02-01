/* ============================================
   Dolores - Chat Application
   ============================================ */

(function () {
  'use strict';

  // --- State ---
  let state = {
    apiKey: localStorage.getItem('dolores_apiKey') || '',
    assistantId: localStorage.getItem('dolores_assistantId') || '',
    assistantName: localStorage.getItem('dolores_assistantName') || '',
    threadId: null,
    isStreaming: false,
    assistants: []
  };

  // --- DOM Elements ---
  const $ = (sel) => document.querySelector(sel);
  const setupScreen = $('#setup-screen');
  const chatScreen = $('#chat-screen');
  const apiKeyInput = $('#api-key-input');
  const toggleKeyVis = $('#toggle-key-vis');
  const connectBtn = $('#connect-btn');
  const assistantSection = $('#assistant-section');
  const assistantSelect = $('#assistant-select');
  const startChatBtn = $('#start-chat-btn');
  const setupError = $('#setup-error');
  const messagesContainer = $('#messages');
  const welcomeMsg = $('#welcome-msg');
  const messageInput = $('#message-input');
  const sendBtn = $('#send-btn');
  const assistantNameLabel = $('#assistant-name');
  const newChatBtn = $('#new-chat-btn');
  const settingsBtn = $('#settings-btn');
  const settingsModal = $('#settings-modal');
  const closeSettings = $('#close-settings');
  const settingsApiKey = $('#settings-api-key');
  const settingsAssistant = $('#settings-assistant');
  const saveSettingsBtn = $('#save-settings-btn');
  const backToSetupBtn = $('#back-to-setup-btn');

  // --- Configure marked ---
  if (typeof marked !== 'undefined') {
    marked.setOptions({
      breaks: true,
      gfm: true
    });
  }

  // --- Initialization ---
  function init() {
    // Restore saved API key
    if (state.apiKey) {
      apiKeyInput.value = state.apiKey;
      connectBtn.disabled = false;
    }

    bindEvents();
  }

  function bindEvents() {
    // Setup screen
    apiKeyInput.addEventListener('input', () => {
      connectBtn.disabled = !apiKeyInput.value.trim();
    });

    apiKeyInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !connectBtn.disabled) {
        e.preventDefault();
        connectBtn.click();
      }
    });

    toggleKeyVis.addEventListener('click', () => {
      const isPassword = apiKeyInput.type === 'password';
      apiKeyInput.type = isPassword ? 'text' : 'password';
    });

    connectBtn.addEventListener('click', handleConnect);
    assistantSelect.addEventListener('change', () => {
      startChatBtn.disabled = !assistantSelect.value;
    });
    startChatBtn.addEventListener('click', handleStartChat);

    // Chat screen
    messageInput.addEventListener('input', handleInputResize);
    messageInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        if (!sendBtn.disabled) sendMessage();
      }
    });
    sendBtn.addEventListener('click', sendMessage);
    newChatBtn.addEventListener('click', startNewChat);

    // Settings
    settingsBtn.addEventListener('click', openSettings);
    closeSettings.addEventListener('click', closeSettingsModal);
    settingsModal.querySelector('.modal-backdrop').addEventListener('click', closeSettingsModal);
    saveSettingsBtn.addEventListener('click', handleSaveSettings);
    backToSetupBtn.addEventListener('click', () => {
      closeSettingsModal();
      showScreen('setup');
    });
  }

  // --- API Helpers ---
  async function apiRequest(method, path, body = null) {
    const options = {
      method,
      headers: {
        'Content-Type': 'application/json',
        'X-API-Key': state.apiKey
      }
    };
    if (body) options.body = JSON.stringify(body);

    const res = await fetch(path, options);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || `Request failed (${res.status})`);
    }
    return res;
  }

  // --- Setup Handlers ---
  async function handleConnect() {
    const key = apiKeyInput.value.trim();
    if (!key) return;

    showError('');
    setLoading(connectBtn, true);

    try {
      state.apiKey = key;
      localStorage.setItem('dolores_apiKey', key);

      await apiRequest('POST', '/api/validate');
      const res = await apiRequest('GET', '/api/assistants');
      state.assistants = await res.json();

      populateAssistantSelect(assistantSelect, state.assistants);

      // Restore previously selected assistant
      if (state.assistantId) {
        assistantSelect.value = state.assistantId;
        startChatBtn.disabled = false;
      }

      assistantSection.classList.remove('hidden');
    } catch (err) {
      showError(err.message);
      state.apiKey = '';
      localStorage.removeItem('dolores_apiKey');
    } finally {
      setLoading(connectBtn, false);
    }
  }

  function handleStartChat() {
    const selectedId = assistantSelect.value;
    if (!selectedId) return;

    state.assistantId = selectedId;
    const opt = assistantSelect.options[assistantSelect.selectedIndex];
    state.assistantName = opt.textContent;

    localStorage.setItem('dolores_assistantId', state.assistantId);
    localStorage.setItem('dolores_assistantName', state.assistantName);

    assistantNameLabel.textContent = state.assistantName;
    showScreen('chat');
    messageInput.focus();
  }

  // --- Chat Functions ---
  async function sendMessage() {
    const content = messageInput.value.trim();
    if (!content || state.isStreaming) return;

    // Create thread if needed
    if (!state.threadId) {
      try {
        const res = await apiRequest('POST', '/api/threads');
        const thread = await res.json();
        state.threadId = thread.id;
      } catch (err) {
        appendSystemMessage('Failed to create thread: ' + err.message);
        return;
      }
    }

    // Hide welcome message
    if (welcomeMsg) {
      welcomeMsg.remove();
    }

    // Add user message
    appendMessage('user', content);

    // Clear input
    messageInput.value = '';
    messageInput.style.height = 'auto';
    updateSendButton();

    // Show typing indicator
    const typingEl = showTypingIndicator();

    // Stream response
    state.isStreaming = true;
    updateSendButton();

    try {
      const response = await fetch(`/api/threads/${state.threadId}/messages`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-API-Key': state.apiKey
        },
        body: JSON.stringify({
          content,
          assistantId: state.assistantId
        })
      });

      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || `Request failed (${response.status})`);
      }

      // Remove typing indicator and create assistant message
      typingEl.remove();
      const msgEl = appendMessage('assistant', '');
      const bubbleEl = msgEl.querySelector('.message-bubble');

      // Read SSE stream
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let fullText = '';
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          if (!line.startsWith('data: ')) continue;
          const jsonStr = line.slice(6).trim();
          if (!jsonStr) continue;

          try {
            const event = JSON.parse(jsonStr);
            if (event.type === 'delta' && event.content) {
              fullText += event.content;
              renderMarkdown(bubbleEl, fullText);
              scrollToBottom();
            } else if (event.type === 'error') {
              throw new Error(event.error);
            }
          } catch (parseErr) {
            if (parseErr.message !== jsonStr) {
              // Real error, not a JSON parse issue
              if (parseErr.message.includes('error')) {
                appendSystemMessage(parseErr.message);
              }
            }
          }
        }
      }

      // Final render
      if (fullText) {
        renderMarkdown(bubbleEl, fullText);
      }
    } catch (err) {
      typingEl.remove();
      appendSystemMessage('Error: ' + err.message);
    } finally {
      state.isStreaming = false;
      updateSendButton();
      messageInput.focus();
    }
  }

  function appendMessage(role, content) {
    const msgEl = document.createElement('div');
    msgEl.className = `message ${role}`;

    const avatarEl = document.createElement('div');
    avatarEl.className = 'message-avatar';
    avatarEl.textContent = role === 'assistant' ? 'D' : 'Y';

    const bubbleEl = document.createElement('div');
    bubbleEl.className = 'message-bubble';

    if (role === 'assistant' && content) {
      renderMarkdown(bubbleEl, content);
    } else {
      bubbleEl.textContent = content;
    }

    msgEl.appendChild(avatarEl);
    msgEl.appendChild(bubbleEl);
    messagesContainer.appendChild(msgEl);
    scrollToBottom();

    return msgEl;
  }

  function appendSystemMessage(text) {
    const el = document.createElement('div');
    el.className = 'message assistant';

    const avatarEl = document.createElement('div');
    avatarEl.className = 'message-avatar';
    avatarEl.textContent = '!';
    avatarEl.style.background = 'rgba(212, 86, 74, 0.2)';
    avatarEl.style.color = '#D4564A';

    const bubbleEl = document.createElement('div');
    bubbleEl.className = 'message-bubble';
    bubbleEl.style.borderColor = 'rgba(212, 86, 74, 0.3)';
    bubbleEl.textContent = text;

    el.appendChild(avatarEl);
    el.appendChild(bubbleEl);
    messagesContainer.appendChild(el);
    scrollToBottom();
  }

  function showTypingIndicator() {
    const el = document.createElement('div');
    el.className = 'typing-indicator';
    el.innerHTML = `
      <div class="message-avatar">D</div>
      <div class="typing-dots">
        <span></span><span></span><span></span>
      </div>
    `;
    messagesContainer.appendChild(el);
    scrollToBottom();
    return el;
  }

  function renderMarkdown(el, text) {
    if (typeof marked !== 'undefined') {
      el.innerHTML = marked.parse(text);
    } else {
      el.textContent = text;
    }
  }

  async function startNewChat() {
    state.threadId = null;

    // Clear messages
    messagesContainer.innerHTML = '';

    // Re-add welcome message
    const welcome = document.createElement('div');
    welcome.className = 'welcome-message';
    welcome.innerHTML = `
      <div class="welcome-seal">D</div>
      <h3>Good day.</h3>
      <p>What can I help you with?</p>
    `;
    messagesContainer.appendChild(welcome);

    messageInput.focus();
  }

  // --- Settings ---
  function openSettings() {
    settingsApiKey.value = state.apiKey;
    populateAssistantSelect(settingsAssistant, state.assistants);
    settingsAssistant.value = state.assistantId;
    settingsModal.classList.remove('hidden');
  }

  function closeSettingsModal() {
    settingsModal.classList.add('hidden');
  }

  async function handleSaveSettings() {
    const newKey = settingsApiKey.value.trim();
    const newAssistant = settingsAssistant.value;

    if (newKey && newKey !== state.apiKey) {
      state.apiKey = newKey;
      localStorage.setItem('dolores_apiKey', newKey);

      // Reload assistants with new key
      try {
        const res = await apiRequest('GET', '/api/assistants');
        state.assistants = await res.json();
        populateAssistantSelect(settingsAssistant, state.assistants);
      } catch (err) {
        // Silently handle - user can retry
      }
    }

    if (newAssistant) {
      state.assistantId = newAssistant;
      const opt = settingsAssistant.options[settingsAssistant.selectedIndex];
      state.assistantName = opt.textContent;
      localStorage.setItem('dolores_assistantId', state.assistantId);
      localStorage.setItem('dolores_assistantName', state.assistantName);
      assistantNameLabel.textContent = state.assistantName;
    }

    closeSettingsModal();
  }

  // --- UI Helpers ---
  function showScreen(name) {
    setupScreen.classList.remove('active');
    chatScreen.classList.remove('active');

    if (name === 'setup') {
      setupScreen.classList.add('active');
    } else {
      chatScreen.classList.add('active');
    }
  }

  function showError(msg) {
    if (msg) {
      setupError.textContent = msg;
      setupError.classList.remove('hidden');
    } else {
      setupError.classList.add('hidden');
    }
  }

  function setLoading(btn, loading) {
    btn.disabled = loading;
    btn.classList.toggle('loading', loading);
  }

  function populateAssistantSelect(selectEl, assistants) {
    const current = selectEl.value;
    selectEl.innerHTML = '<option value="">Select an assistant...</option>';
    assistants.forEach((a) => {
      const opt = document.createElement('option');
      opt.value = a.id;
      opt.textContent = a.name || a.id;
      selectEl.appendChild(opt);
    });
    if (current) selectEl.value = current;
  }

  function handleInputResize() {
    messageInput.style.height = 'auto';
    messageInput.style.height = Math.min(messageInput.scrollHeight, 150) + 'px';
    updateSendButton();
  }

  function updateSendButton() {
    sendBtn.disabled = !messageInput.value.trim() || state.isStreaming;
  }

  messageInput?.addEventListener('input', updateSendButton);

  function scrollToBottom() {
    requestAnimationFrame(() => {
      messagesContainer.scrollTop = messagesContainer.scrollHeight;
    });
  }

  // --- Start ---
  init();
})();
