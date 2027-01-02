'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  hasCompletedProfileSetup,
  markProfileCompletedIfDone,
  serializeUser,
} = require('../utils/userHelpers');

test('brand-new email user with welcomeTokensGrantedAt is NOT profile-complete', () => {
  const user = {
    _id: 'u1',
    email: 'new@example.com',
    authProvider: 'email',
    name: '',
    gender: '',
    age: null,
    bio: '',
    photo: '',
    interests: [],
    relationshipGoal: '',
    tokenBalance: 10,
    welcomeTokensGrantedAt: new Date(),
    profileCompleted: false,
  };
  assert.equal(hasCompletedProfileSetup(user), false);
  assert.equal(serializeUser(user).profileComplete, false);
  assert.equal(serializeUser(user).profileCompleted, false);
});

test('brand-new Google user with name/photo and welcomeTokensGrantedAt is NOT profile-complete', () => {
  const user = {
    _id: 'u2',
    email: 'google@example.com',
    authProvider: 'google',
    name: 'Test User',
    photo: 'https://lh3.googleusercontent.com/a/avatar',
    gender: '',
    age: null,
    tokenBalance: 10,
    welcomeTokensGrantedAt: new Date(),
    profileCompleted: false,
  };
  assert.equal(hasCompletedProfileSetup(user), false);
  assert.equal(serializeUser(user).profileComplete, false);
});

test('falsely stamped blank email/Google accounts are NOT treated as complete', async () => {
  const blankEmail = {
    _id: 'u3',
    email: 'blank@example.com',
    authProvider: 'email',
    name: '',
    gender: '',
    age: null,
    profileCompleted: true,
    welcomeTokensGrantedAt: new Date(),
  };
  const blankGoogle = {
    _id: 'u4',
    email: 'blank-google@example.com',
    authProvider: 'google',
    name: 'Google Name',
    photo: 'https://lh3.googleusercontent.com/a/avatar',
    gender: '',
    age: null,
    profileCompleted: true,
    welcomeTokensGrantedAt: new Date(),
  };
  assert.equal(hasCompletedProfileSetup(blankEmail), false);
  assert.equal(await markProfileCompletedIfDone(blankEmail), false);
  assert.equal(hasCompletedProfileSetup(blankGoogle), false);
  assert.equal(await markProfileCompletedIfDone(blankGoogle), false);
});

test('real completed user stays complete even after clearing bio and photo', async () => {
  const user = {
    _id: 'u5',
    email: 'done@example.com',
    name: 'Alex',
    gender: 'Man',
    age: 22,
    bio: '',
    photo: '',
    profileCompleted: true,
  };
  assert.equal(hasCompletedProfileSetup(user), true);
  assert.equal(await markProfileCompletedIfDone(user), true);
  assert.equal(serializeUser(user).profileComplete, true);
});

test('legacy completed user without profileCompleted flag still counts as complete', () => {
  const user = {
    _id: 'u6',
    email: 'legacy@example.com',
    name: 'Alex',
    gender: 'Woman',
    age: 24,
    profileCompleted: false,
  };
  assert.equal(hasCompletedProfileSetup(user), true);
  assert.equal(serializeUser(user).profileComplete, true);
});
