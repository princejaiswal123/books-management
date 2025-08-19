  const express = require('express')
 const jwt = require('jsonwebtoken')
 const bcrypt = require('bcrypt')
  const redis = require('redis')
   const parserB = require('body-parser')
const cron = require('node-cron')
  const { v4: uuidv4 } = require('uuid');
const app = express();
app.use(parserB.json())

   const JWT_SEC = 'secretkey'
const PORT = 3000
  const rClient = redis.createClient();
  rClient.connect().catch(console.error)
  const users = new Map()
const booksDB = new Map()
function createToken(user) {
  return jwt.sign({ id: user.id, username: user.username }, JWT_SEC);
}

     function auth(req, res, next) {
  const header = req.headers.authorization;
  if (!header) return res.status(401).send('Missing auth');
  const token = header.split(' ')[1];
  try {
    const data = jwt.verify(token, JWT_SEC);
    req.user = data;
    next();
  } catch {
    res.status(401).send('Invalid token');
  }
}

async function getCached(userId) {
  const key = `books:${userId}`;
  const data = await rClient.get(key);
  return data ? JSON.parse(data) : null;
}

async function setCache(userId, books) {
  const key = `books:${userId}`;
  await rClient.set(key, JSON.stringify(books), { EX: 120 })
}

async function clearCache(userId) {
  await rClient.del(`books:${userId}`);
}
app.post('/signup', async (req, res) => {
  const { username, password } = req.body;
  if (users.has(username)) return res.status(400).send('User exists');
   const pHash = await bcrypt.hash(password, 10);
     const id = uuidv4();
  users.set(username, { id, username, pHash });
  booksDB.set(id, []);
  res.json({ token: createToken({ id, username }) });
})
app.post('/login', async (req, res) => {
  const { username, password } = req.body;
      const user = users.get(username);
  if (!user) return res.status(400).send('Invalid');
     const valid = await bcrypt.compare(password, user.pHash);
  if (!valid) return res.status(400).send('Invalid');
  res.json({ token: createToken(user) });
})
app.get('/books', auth, async (req, res) => {
      const userId = req.user.id;
    const cached = await getCached(userId)
  if (cached) return res.json(cached)
  const books = booksDB.get(userId) || []
  await setCache(userId, books);
  res.json(books);
})
app.post('/books', auth, async (req, res) => {
    const userId = req.user.id;
     const { title, author } = req.body;
  if (!title || !author) return res.status(400).send('title and author required');

  const books = booksDB.get(userId) || [];
    books.push({ id: uuidv4(), title, author });
     booksDB.set(userId, books);
   await clearCache(userId);
  res.status(201).send('Book added');
})

app.put('/books/:id', auth, async (req, res) => {
    const userId = req.user.id;
  const { id } = req.params;
   const { title, author } = req.body;

      const books = booksDB.get(userId) || [];
  const book = books.find(b => b.id === id);
  if (!book) return res.status(404).send('Book not found');

  if (title) book.title = title;
  if (author) book.author = author;

  await clearCache(userId);
  res.send('Book updated');
})
app.delete('/books/:id', auth, async (req, res) => {
  const userId = req.user.id;
    const { id } = req.params;

  let books = booksDB.get(userId) || []
    const iniLengthh = books.length
     books = books.filter(b => b.id !== id);
  if (books.length === iniLengthh) return res.status(404).send('Book not found');

  booksDB.set(userId, books)
    await clearCache(userId)
  res.send('Book deleted')
})

app.post('/books/bulk', auth, async (req, res) => {
     const userId = req.user.id;
  const books = req.body;
  if (!Array.isArray(books) || books.some(b => !b.title || !b.author))
    return res.status(400).send('Array of books with title and author required');

  const key = `bulk:${userId}`;
  await rClient.set(key, JSON.stringify(books));
  res.send('Books will be added later.');
})

cron.schedule('*/2 * * * *', async () => {
  console.log('Running bulk insert cron job...');
  try {
    const keys = await rClient.keys('bulk:*');
    for (const key of keys) {
      const userId = key.split(':')[1];
      const bulkBooksStr = await rClient.get(key);
      if (!bulkBooksStr) continue;
      const bulkBooks = JSON.parse(bulkBooksStr);

      const userBooks = booksDB.get(userId) || [];
      bulkBooks.forEach(b => userBooks.push({ id: uuidv4(), title: b.title, author: b.author }));
       booksDB.set(userId, userBooks)
        await rClient.del(key)
        await clearCache(userId)
      console.log(`Added ${bulkBooks.length} bulk books for user ${userId}`);
    }
  } catch (e) {
    console.error('Cron job error:', e)
  }
})
app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`)
})