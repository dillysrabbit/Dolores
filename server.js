const express = require('express');
const OpenAI = require('openai');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.static(path.join(__dirname, 'public')));
app.use(express.json());

function getOpenAI(req) {
  const apiKey = req.headers['x-api-key'];
  if (!apiKey) {
    const err = new Error('API key is required');
    err.status = 401;
    throw err;
  }
  return new OpenAI({ apiKey });
}

// Validate API key
app.post('/api/validate', async (req, res) => {
  try {
    const openai = getOpenAI(req);
    await openai.models.list();
    res.json({ valid: true });
  } catch (err) {
    const status = err.status || 500;
    res.status(status).json({ valid: false, error: err.message });
  }
});

// List assistants
app.get('/api/assistants', async (req, res) => {
  try {
    const openai = getOpenAI(req);
    const assistants = await openai.beta.assistants.list({ limit: 100, order: 'desc' });
    res.json(assistants.data);
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

// Create thread
app.post('/api/threads', async (req, res) => {
  try {
    const openai = getOpenAI(req);
    const thread = await openai.beta.threads.create();
    res.json(thread);
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

// Send message and stream response
app.post('/api/threads/:threadId/messages', async (req, res) => {
  try {
    const openai = getOpenAI(req);
    const { threadId } = req.params;
    const { content, assistantId } = req.body;

    if (!content || !assistantId) {
      return res.status(400).json({ error: 'content and assistantId are required' });
    }

    // Add user message to thread
    await openai.beta.threads.messages.create(threadId, {
      role: 'user',
      content
    });

    // Set up Server-Sent Events
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');

    // Stream the run
    const stream = openai.beta.threads.runs.stream(threadId, {
      assistant_id: assistantId
    });

    stream.on('textDelta', (delta) => {
      if (delta.value) {
        res.write(`data: ${JSON.stringify({ type: 'delta', content: delta.value })}\n\n`);
      }
    });

    stream.on('textDone', () => {
      res.write(`data: ${JSON.stringify({ type: 'done' })}\n\n`);
      res.end();
    });

    stream.on('error', (err) => {
      res.write(`data: ${JSON.stringify({ type: 'error', error: err.message })}\n\n`);
      res.end();
    });

    // Handle client disconnect
    req.on('close', () => {
      stream.abort();
    });

  } catch (err) {
    if (!res.headersSent) {
      res.status(err.status || 500).json({ error: err.message });
    }
  }
});

app.listen(PORT, () => {
  console.log(`\n  Dolores is running at http://localhost:${PORT}\n`);
});
