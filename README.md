# 🚀 DevPilot AI

**An AI-powered workspace for understanding, searching, and interacting with your project documents.**

DevPilot AI is a full-stack AI application that allows users to upload PDF documents, organize them into workspaces, and ask questions about their content using Retrieval-Augmented Generation (RAG).

Instead of manually searching through lengthy documents, users can interact with their uploaded knowledge through an AI-powered conversational interface.

🌐 **Live Demo:** https://devpilot-ai-gamma.vercel.app/

---

## ✨ Features

- **User Authentication:** Secure registration and login using JWT-based authentication.
- **Google OAuth:** Sign in using your Google account.
- **Workspace Management:** Create, organize, rename, and delete workspaces.
- **PDF Upload:** Upload and manage PDF documents within workspaces.
- **AI-Powered Q&A:** Ask questions about uploaded documents using RAG.
- **Vector Search:** Retrieve relevant document chunks using Pinecone.
- **Contextual Conversations:** Maintain chat history and contextual follow-up questions.
- **Multiple Chats:** Create and manage separate conversations within workspaces.
- **Streaming Responses:** Receive AI responses progressively.
- **Source Citations:** View references to the documents used to generate answers.
- **Document Processing:** Background document indexing using BullMQ and Redis.
- **Chat Summarization:** Maintain conversational context efficiently using rolling summaries.
- **Usage Tracking:** Track AI usage and token consumption.
- **Responsive Interface:** Modern interface designed for different screen sizes.
- **Theme Support:** Light and dark modes.

---

## 🛠️ Tech Stack

### Frontend
- React.js
- Vite
- Redux Toolkit
- Tailwind CSS
- Axios
- React Router

### Backend
- Node.js
- Express.js
- MongoDB
- Mongoose
- JWT Authentication
- Google OAuth

### AI & RAG
- Groq
- Google Gemini
- Pinecone Vector Database
- Embeddings
- Retrieval-Augmented Generation (RAG)

### Background Processing & Infrastructure
- Redis
- BullMQ
- Vercel
- Render

---

## 🏗️ Architecture

```text
                  USER
                    |
                    v
             React Frontend
                    |
                    v
             Express Backend
                    |
          +---------+----------+
          |         |          |
          v         v          v
       MongoDB    Redis     AI Models
          |         |       (Groq /
          |         |       Gemini)
          |         |
          v         v
       Chat &    BullMQ
      Workspace  Workers
       Data         |
                    v
              Document Indexing
                    |
                    v
             Embedding Generation
                    |
                    v
              Pinecone Vector DB
                    |
                    v
             Relevant Context
                    |
                    v
              AI Response
```

---

## ⚙️ Getting Started

Follow these steps to run DevPilot AI locally.

### 1. Clone the repository

```bash
git clone https://github.com/omsalunkhe17/devpilot-ai.git
cd devpilot-ai
```

### 2. Install frontend dependencies

```bash
cd FRONTEND
npm install
```

### 3. Install backend dependencies

Open another terminal:

```bash
cd BACKEND
npm install
```

### 4. Configure environment variables

Create the required `.env` files in the frontend and backend directories.

Configure your database, Redis, authentication, Google OAuth, AI provider, Pinecone, and email service credentials.

Use the actual variable names from your project's environment configuration. Never commit real credentials or `.env` files to GitHub.

### 5. Start the backend

```bash
cd BACKEND
npm run dev
```

### 6. Start the frontend

```bash
cd FRONTEND
npm run dev
```

### 7. Start the document worker

If your backend uses a separate worker process during local development, open another terminal:

```bash
cd BACKEND
npm run worker:documents
```

The application should now be available at:

http://localhost:5173

---

## 🔐 Security

- JWT-based authentication using HTTP-only cookies.
- Password hashing.
- Protected API routes.
- Environment-based configuration.
- Secure handling of application credentials.
- Workspace-level document access controls.

---

## 🎯 Project Objective

The main objective of DevPilot AI is to make document-based information retrieval easier and more efficient through AI.

By combining vector search, embeddings, and large language models, the application provides a conversational way to explore and understand information stored in documents.

---

## 👨‍💻 Author

**Om Salunkhe**

- GitHub: [omsalunkhe17](https://github.com/omsalunkhe17)
- Project: [DevPilot AI](https://devpilot-ai-gamma.vercel.app/)

---

⭐ If you find this project interesting, consider giving the repository a star!