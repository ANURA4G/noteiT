import { useCallback, useEffect, useState } from 'react';
import PrivateQuestionDialog from './components/PrivateQuestionDialog.jsx';
import ArchiveScreen from './pages/ArchiveScreen.jsx';
import SyncScreen from './pages/SyncScreen.jsx';
import SyncClientScreen from './pages/SyncClientScreen.jsx';
import LockScreen from './pages/LockScreen.jsx';
import OpenedMemory from './pages/OpenedMemory.jsx';
import PrivateQuestionsSetup from './pages/PrivateQuestionsSetup.jsx';
import SetupScreen from './pages/SetupScreen.jsx';
import WritingScreen from './pages/WritingScreen.jsx';
import { api } from './services/api.js';

const INACTIVITY_LIMIT = 10 * 60 * 1000;
const WELCOME_CHANGE_INTERVAL = 2 * 60 * 60 * 1000;
const WELCOME_LINES = [
  'What would you like to leave here?',
  'What stayed with you today?',
  'What deserves to be remembered?',
  'Tell this page what happened.',
  'What did you carry through today?',
  'Leave the noise outside. What remains?',
  'Which moment should not disappear?',
  'What could you not say aloud?',
  'How did today really feel?',
  'What would your future self understand?',
  'What made this day different?',
  'Write it before the feeling changes.',
  'What is sitting quietly in your mind?',
  'What do you want this page to hold?',
  'Which part of today belongs here?',
  'Tell NOTEit! what you remember.',
];

const WELCOME_KEYS = {
  index: 'noteit.welcome.index',
  changedAt: 'noteit.welcome.changedAt',
  visits: 'noteit.welcome.visits',
};

function secureRandomIndex(length, excludedIndex = -1) {
  if (length < 1) throw new Error('Nothing is available to choose from.');
  if (length === 1) return 0;

  const range = 0x1_0000_0000;
  const limit = range - (range % length);
  const values = new Uint32Array(1);
  let selected;
  do {
    do crypto.getRandomValues(values); while (values[0] >= limit);
    selected = values[0] % length;
  } while (selected === excludedIndex);
  return selected;
}

function welcomeLineForThisVisit() {
  try {
    const storedIndex = Number.parseInt(localStorage.getItem(WELCOME_KEYS.index), 10);
    const currentIndex = Number.isInteger(storedIndex) && storedIndex >= 0 && storedIndex < WELCOME_LINES.length
      ? storedIndex
      : 0;
    const changedAt = Number.parseInt(localStorage.getItem(WELCOME_KEYS.changedAt), 10) || Date.now();
    const visits = (Number.parseInt(localStorage.getItem(WELCOME_KEYS.visits), 10) || 0) + 1;
    const shouldChange = Date.now() - changedAt >= WELCOME_CHANGE_INTERVAL || visits >= 3;
    const nextIndex = shouldChange ? secureRandomIndex(WELCOME_LINES.length, currentIndex) : currentIndex;

    localStorage.setItem(WELCOME_KEYS.index, String(nextIndex));
    localStorage.setItem(WELCOME_KEYS.changedAt, String(shouldChange ? Date.now() : changedAt));
    localStorage.setItem(WELCOME_KEYS.visits, String(shouldChange ? 0 : visits));
    return WELCOME_LINES[nextIndex];
  } catch {
    return WELCOME_LINES[0];
  }
}

const EMPTY_ATTEMPTS = { failures: 0, lockouts: 0, blockedUntil: 0 };

export default function App() {
  const [screen, setScreen] = useState('loading');
  const [security, setSecurity] = useState(null);
  const [unlocked, setUnlocked] = useState(false);
  const [questions, setQuestions] = useState([]);
  const [dialog, setDialog] = useState(null);
  const [lastQuestionIndex, setLastQuestionIndex] = useState(-1);
  const [attempts, setAttempts] = useState(EMPTY_ATTEMPTS);
  const [memories, setMemories] = useState([]);
  const [archiveLoading, setArchiveLoading] = useState(false);
  const [archiveError, setArchiveError] = useState('');
  const [openedMemory, setOpenedMemory] = useState(null);
  const [welcomeLine, setWelcomeLine] = useState(WELCOME_LINES[0]);
  const [migrationNotice, setMigrationNotice] = useState('');
  const [startupError, setStartupError] = useState('');

  useEffect(() => {
    let active = true;
    api.securityStatus()
      .then((status) => {
        if (!active) return;
        setSecurity(status);
        setScreen(status.initialized ? 'locked' : 'setup');
      })
      .catch((error) => {
        if (active) setStartupError(error.message);
      });
    return () => { active = false; };
  }, []);

  const lockApp = useCallback(() => {
    void api.lockVault().catch(() => {});
    setUnlocked(false);
    setQuestions([]);
    setMemories([]);
    setOpenedMemory(null);
    setDialog(null);
    setLastQuestionIndex(-1);
    setAttempts(EMPTY_ATTEMPTS);
    setArchiveError('');
    setMigrationNotice('');
    setScreen('locked');
  }, []);

  useEffect(() => {
    if (!unlocked) return undefined;
    let timer;
    const resetTimer = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(lockApp, INACTIVITY_LIMIT);
    };
    const events = ['pointerdown', 'keydown', 'scroll', 'touchstart'];
    events.forEach((event) => window.addEventListener(event, resetTimer, { passive: true }));
    resetTimer();
    return () => {
      window.clearTimeout(timer);
      events.forEach((event) => window.removeEventListener(event, resetTimer));
    };
  }, [unlocked, lockApp]);

  async function enterUnlockedApp() {
    const questionStatus = await api.securityQuestionsStatus();
    setWelcomeLine(welcomeLineForThisVisit());

    if (!questionStatus.configured) {
      setScreen('questions-setup');
      return;
    }

    const result = await api.listSecurityQuestions();
    setQuestions(result.questions);
    setScreen('writing');
  }

  async function setup(password) {
    await api.setupVault(password);
    setSecurity({ initialized: true });
    setUnlocked(true);
    await enterUnlockedApp();
  }

  async function unlock(password) {
    try {
      const result = await api.unlockVault(password);
      setUnlocked(true);
      if (result.failedMigrations > 0) {
        setMigrationNotice(`${result.failedMigrations} older NotedOne${result.failedMigrations === 1 ? '' : 's'} could not be copied. The originals remain untouched.`);
      }
      await enterUnlockedApp();
    } catch (error) {
      setUnlocked(false);
      await api.lockVault().catch(() => {});
      throw error;
    }
  }

  async function setupQuestions(entries) {
    await api.setupSecurityQuestions(entries);
    const result = await api.listSecurityQuestions();
    setQuestions(result.questions);
    setScreen('writing');
  }

  async function saveMemory({ date, dayName, story }) {
    if (!unlocked) {
      lockApp();
      throw new Error('NOTEit! locked while you were writing. Please open it again.');
    }
    await api.saveMemory({ date, dayName, story });
  }

  async function requestArchive() {
    setOpenedMemory(null);
    setScreen('archive');
    setArchiveLoading(true);
    setArchiveError('');
    try {
      const result = await api.listMemories();
      setMemories(result.memories);
    } catch (error) {
      setArchiveError(error.message);
    } finally {
      setArchiveLoading(false);
    }
  }

  function requestMemory(memory) {
    if (memory.unavailable) {
      setArchiveError('This NotedOne appears damaged and cannot be opened. It has not been deleted.');
      return;
    }
    if (questions.length !== 5) {
      setArchiveError('Your private questions could not be found. Lock and open NOTEit! again.');
      return;
    }
    const questionIndex = secureRandomIndex(questions.length, lastQuestionIndex);
    setLastQuestionIndex(questionIndex);
    setDialog({ memory, question: questions[questionIndex] });
  }

  async function confirmMemory(answer) {
    const now = Date.now();
    if (attempts.blockedUntil > now) {
      const seconds = Math.ceil((attempts.blockedUntil - now) / 1000);
      throw new Error(`That does not feel right. Take a moment and try again in ${seconds} seconds.`);
    }

    const result = await api.openMemory(dialog.memory.id, dialog.question.id, answer);
    if (!result.valid) {
      const nextFailures = attempts.failures + 1;
      if (nextFailures >= 3) {
        const delay = Math.min(30_000 * (2 ** attempts.lockouts), 5 * 60_000);
        setAttempts({ failures: 0, lockouts: attempts.lockouts + 1, blockedUntil: now + delay });
      } else {
        setAttempts({ ...attempts, failures: nextFailures });
      }
      throw new Error('That does not feel right. Take a moment and try again.');
    }

    // Pick a different random question to gate the delete action on this same memory
    const deleteQuestionIndex = secureRandomIndex(questions.length, lastQuestionIndex);
    setAttempts(EMPTY_ATTEMPTS);
    setOpenedMemory({
      content: result.memory,
      id: dialog.memory.id,
      deleteQuestion: questions[deleteQuestionIndex],
    });
    setDialog(null);
    setScreen('opened');
  }


  async function deleteOpenedMemory(answer) {
    if (!openedMemory?.id || !unlocked) {
      lockApp();
      throw new Error('NOTEit! locked while you were here. Please open it again.');
    }
    await api.deleteMemory(openedMemory.id, openedMemory.deleteQuestion.id, answer);
    // Deletion succeeded — clear the opened memory and return to a refreshed archive
    setOpenedMemory(null);
    setAttempts(EMPTY_ATTEMPTS);
    setScreen('archive');
    setArchiveLoading(true);
    setArchiveError('');
    try {
      const result = await api.listMemories();
      setMemories(result.memories);
    } catch (error) {
      setArchiveError(error.message);
    } finally {
      setArchiveLoading(false);
    }
  }


  const closeOpenedMemory = useCallback(() => {
    setOpenedMemory(null);
    setScreen((current) => (current === 'opened' ? 'archive' : current));
  }, []);

  function returnToWriting() {
    setOpenedMemory(null);
    setDialog(null);
    setMemories([]);
    setScreen('writing');
  }


  if (startupError) {
    return (
      <main className="centered-screen fatal-state">
        <h1>NOTEit!</h1>
        <p>{startupError}</p>
        <p>Close and reopen NOTEit!. Your encrypted vault has not been removed.</p>
      </main>
    );
  }

  if (screen === 'loading') {
    return <main className="centered-screen loading-state"><p>Opening the door…</p></main>;
  }

  return (
    <>
      {screen === 'setup' && <SetupScreen onSetup={setup} />}
      {screen === 'locked' && <LockScreen onUnlock={unlock} />}
      {screen === 'questions-setup' && (
        <PrivateQuestionsSetup onSetup={setupQuestions} onLock={lockApp} />
      )}
      {screen === 'writing' && (
        <WritingScreen
          welcomeLine={welcomeLine}
          migrationNotice={migrationNotice}
          onSave={saveMemory}
          onOpenArchive={requestArchive}
          onLock={lockApp}
        />
      )}
      {screen === 'archive' && (
        <ArchiveScreen
          memories={memories}
          loading={archiveLoading}
          error={archiveError}
          onOpenMemory={requestMemory}
          onBack={returnToWriting}
          onLock={lockApp}
          onSync={() => setScreen('sync')}
        />
      )}
      {screen === 'sync' && (
        navigator.userAgent.includes('Android') 
          ? <SyncClientScreen onBack={() => setScreen('archive')} />
          : <SyncScreen onBack={() => setScreen('archive')} />
      )}
      {screen === 'opened' && openedMemory && (
        <OpenedMemory
          memory={openedMemory.content}
          memoryId={openedMemory.id}
          question={openedMemory.deleteQuestion}
          blockedUntil={attempts.blockedUntil}
          onClose={closeOpenedMemory}
          onLock={lockApp}
          onDelete={deleteOpenedMemory}
        />
      )}
      {dialog && (
        <PrivateQuestionDialog
          question={dialog.question}
          blockedUntil={attempts.blockedUntil}
          onSubmit={confirmMemory}
          onClose={() => setDialog(null)}
        />
      )}
    </>
  );
}
