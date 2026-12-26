import { invoke } from '@tauri-apps/api/core';

async function command(name, args = {}) {
  try {
    return await invoke(name, args);
  } catch (error) {
    throw new Error(typeof error === 'string' ? error : 'NOTEit! could not access its private vault.');
  }
}

export const api = {
  securityStatus: () => command('security_status'),
  setupVault: (password) => command('setup_vault', { password }),
  unlockVault: (password) => command('unlock_vault', { password }),
  lockVault: () => command('lock_vault'),
  securityQuestionsStatus: () => command('security_questions_status'),
  setupSecurityQuestions: (questions) => command('setup_security_questions', { payload: questions }),
  listSecurityQuestions: () => command('list_security_questions'),
  listMemories: () => command('list_noted_ones'),
  saveMemory: ({ date, dayName, story }) => command('save_noted_one', {
    payload: { date, dayName, story },
  }),
  openMemory: (memoryId, questionId, answer) => command('open_noted_one', {
    memoryId,
    questionId,
    answer,
  }),
  deleteMemory: (memoryId, questionId, answer) => command('delete_noted_one', {
    memoryId,
    questionId,
    answer,
  }),
  startSyncServer: () => command('start_sync_server'),
  getRawNote: (id) => command('get_raw_note', { id }),
  saveRawNote: (id, bytes) => command('save_raw_note', { id, bytes }),
};
