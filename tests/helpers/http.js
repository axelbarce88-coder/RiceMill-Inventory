'use strict';

const session = require('express-session');
const request = require('supertest');
const { createApp } = require('../../src/app');

/** App with an in-memory session store (the MySQL store is exercised in production/dev). */
function makeApp() {
  return createApp({ sessionStore: new session.MemoryStore() });
}

const tokenFrom = (html) => {
  const m = /name="csrf-token" content="([^"]+)"/.exec(html) || /name="_csrf" value="([^"]+)"/.exec(html);
  return m ? m[1] : null;
};

/** Returns a supertest agent signed in as `user`, plus a function that fetches a fresh CSRF token. */
async function login(app, user) {
  const agent = request.agent(app);
  const page = await agent.get('/login');
  const res = await agent.post('/login').type('form').send({ _csrf: tokenFrom(page.text), username: user.username, password: user.password });
  if (res.status !== 303) throw new Error(`login failed for ${user.username}: ${res.status}`);
  agent.csrf = async (path = '/account') => tokenFrom((await agent.get(path)).text);
  return agent;
}

module.exports = { makeApp, login, tokenFrom, request };
