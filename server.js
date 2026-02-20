// server.js

const express = require('express');
const http = require('http');
const socketIo = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = socketIo(server);

const PORT = process.env.PORT || 3000;

// --- CORE GAME LOGIC CONSTANTS ---
const WINNING_SCORE = 10000;
const MIN_SCORE_TO_GET_ON_BOARD = 500;
const DICE_COUNT = 6;

let currentGameId = 0;
let gameState = {
  players: [],
  currentPlayerIndex: 0,
  turnScore: 0,
  dice: [],
  log: [],
  status: 'NotStarted',
};


// Tell Express to serve the static files (HTML, CSS, client-side JS) from the 'public' directory
app.use(express.static('public'));

// This runs when a new player connects
io.on('connection', (socket) => {
  console.log('A user connected with socket ID:', socket.id);

  socket.on('startGame', () => {
    console.log('Received startGame request. Initializing game...');
    currentGameId++;

    // Create the initial game state (this is the "source of truth")
    gameState = {
      players: [
          { id: 0, name: 'Player Commander', score: 0, isOnBoard: false },
          { id: 1, name: 'AI Heretek', score: 0, isOnBoard: false },
      ],
      currentPlayerIndex: 0,
      turnScore: 0,
      dice: Array.from({ length: DICE_COUNT }, (_, i) => ({ id: i, value: 1, isSelected: false, isLocked: false, isScoring: false })),
      log: ["The battle for glory begins!"],
      status: 'PlayerTurn',
    };

    // Broadcast the brand new game state to EVERYONE connected
    io.emit('gameStateUpdate', gameState);
  });

  socket.on('rollDice', () => {
    handleRoll();
  });

  socket.on('toggleDieSelection', (dieId) => {
    handleDieClick(dieId);
  });

  socket.on('bankScore', () => {
    handleBankOrContinue('Bank');
  });

  socket.on('continueTurn', () => {
    handleBankOrContinue('Continue');
  });

  socket.on('disconnect', () => {
    console.log('User disconnected with socket ID:', socket.id);
  });
});

// --- CORE GAME LOGIC FUNCTIONS ---

function calculateScore(diceValues) {
  let score = 0;
  const counts = [0, 0, 0, 0, 0, 0, 0];
  diceValues.forEach(val => counts[val]++);
  let usedDice = [];
  let remainingValues = [...diceValues];

  remainingValues.sort((a, b) => a - b);

  // Special combinations on a full roll of 6 dice
  if (diceValues.length === 6) {
    // Straights
    if (remainingValues.join(',') === '1,2,3,4,5,6') {
      return { score: 1500, usedDice: diceValues };
    }
    // Three Pairs
    if (counts.filter(c => c === 2).length === 3) {
      return { score: 1500, usedDice: diceValues };
    }
    // 4 of a kind + a pair
    const fourOfaKindValue = counts.indexOf(4);
    const pairValue = counts.indexOf(2);
    if (fourOfaKindValue !== -1 && pairValue !== -1) {
      return { score: 1500, usedDice: diceValues };
    }
    // Two triplets
    if (counts.filter(c => c === 3).length === 2) {
      return { score: 2500, usedDice: diceValues };
    }
  }

  // Three or more of a kind
  for (let i = 1; i <= 6; i++) {
    if (counts[i] >= 3) {
      let baseScore = (i === 1) ? 1000 : i * 100;
      score += baseScore * (1 << (counts[i] - 3));
      for (let j = 0; j < counts[i]; j++) {
        usedDice.push(i);
        const indexToRemove = remainingValues.indexOf(i);
        if (indexToRemove > -1) remainingValues.splice(indexToRemove, 1);
      }
    }
  }

  // Singles (1s and 5s) from remaining dice
  let diceLeft = [...remainingValues];
  diceLeft.forEach(val => {
    if (val === 1) {
      score += 100;
      usedDice.push(1);
    } else if (val === 5) {
      score += 50;
      usedDice.push(5);
    }
  });

  return { score, usedDice: usedDice.sort((a, b) => a - b) };
}

function getScoringValues(diceValues) {
  const scoringDieValues = new Set();
  const counts = [0, 0, 0, 0, 0, 0, 0];
  diceValues.forEach(v => counts[v]++);

  // Check for special cases only on a full 6-dice roll
  if (diceValues.length === 6) {
    const isStraight = new Set(diceValues).size === 6;
    const isThreePairs = counts.filter(c => c === 2).length === 3;
    const isFourAndPair = counts.includes(4) && counts.includes(2);
    const isTwoTriplets = counts.filter(c => c === 3).length === 2;

    if (isStraight || isThreePairs || isFourAndPair || isTwoTriplets) {
      diceValues.forEach(v => scoringDieValues.add(v));
      return scoringDieValues; // All dice are scoring
    }
  }

  // Check for sets of 3 or more
  for (let i = 1; i <= 6; i++) {
    if (counts[i] >= 3) {
      scoringDieValues.add(i);
    }
  }

  // Check for individual 1s and 5s
  if (counts[1] > 0) scoringDieValues.add(1);
  if (counts[5] > 0) scoringDieValues.add(5);

  // Final check: if the entire roll is scoring (e.g., three 1s and three 5s), mark all dice.
  const allDiceScoreCheck = calculateScore(diceValues);
  if (allDiceScoreCheck.usedDice.length === diceValues.length) {
    diceValues.forEach(v => scoringDieValues.add(v));
  }

  return scoringDieValues;
}

function resetDiceState(fullReset = true) {
  if (fullReset) {
    gameState.dice = Array.from({ length: DICE_COUNT }, (_, i) => ({ id: i, value: 1, isSelected: false, isLocked: false, isScoring: false }));
  } else {
    gameState.dice.forEach(d => {
      d.isSelected = false;
      d.isScoring = false;
    });
  }
}

function addToLog(text) {
  gameState.log.push(text);
  // Keep log at reasonable length
  if (gameState.log.length > 50) gameState.log.shift();
}

async function endTurn(outcome) {
  const currentPlayer = gameState.players[gameState.currentPlayerIndex];
  let finalTurnScore = 0;

  if (outcome === 'Bank') {
    finalTurnScore = gameState.turnScore;

    if (!currentPlayer.isOnBoard && finalTurnScore < MIN_SCORE_TO_GET_ON_BOARD) {
      addToLog(`${currentPlayer.name} failed to meet the minimum glory of ${MIN_SCORE_TO_GET_ON_BOARD}. Their tithe is rejected.`);
      finalTurnScore = 0;
    } else {
      currentPlayer.score += finalTurnScore;
      currentPlayer.isOnBoard = true;
      addToLog(`${currentPlayer.name} secures ${finalTurnScore} glory! New total: ${currentPlayer.score}.`);

      if (currentPlayer.score >= WINNING_SCORE) {
        gameState.status = 'Finished';
        addToLog(`${currentPlayer.name} has achieved ULTIMATE VICTORY!`);
        io.emit('gameStateUpdate', gameState);
        return;
      }
    }
  } else {
    addToLog(`${currentPlayer.name} has committed HERESY! All glory lost for this turn.`);
  }

  gameState.turnScore = 0;
  resetDiceState();
  gameState.currentPlayerIndex = (gameState.currentPlayerIndex + 1) % gameState.players.length;

  if (gameState.players[gameState.currentPlayerIndex].id === 1) {
    gameState.status = 'AITurn';
    io.emit('gameStateUpdate', gameState);
    const gameIdAtStartOfAITurn = currentGameId;
    setTimeout(() => aiTurn(gameIdAtStartOfAITurn), 1500);
  } else {
    gameState.status = 'PlayerTurn';
    io.emit('gameStateUpdate', gameState);
  }
}

function handleRoll() {
  if (gameState.status !== 'PlayerTurn' || gameState.currentPlayerIndex !== 0) return;

  const diceToRollCount = gameState.dice.filter(d => !d.isLocked).length;
  if (diceToRollCount === 0) {
    addToLog("Hot Dice! The Emperor provides! Roll all dice again.");
    resetDiceState();
  }

  // Simulate roll (simple version)
  gameState.dice.forEach(d => {
    if (!d.isLocked) d.value = Math.floor(Math.random() * 6) + 1;
  });

  const rolledValues = gameState.dice.filter(d => !d.isLocked).map(d => d.value);
  const scoringValues = getScoringValues(rolledValues);

  if (scoringValues.size === 0) {
    addToLog(`You rolled: ${rolledValues.join(', ')}... A Farkle! That's HERESY!`);
    io.emit('gameStateUpdate', gameState);
    setTimeout(() => endTurn('Heresy'), 1500);
  } else {
    gameState.dice.forEach(d => {
      if (!d.isLocked && scoringValues.has(d.value)) {
        d.isScoring = true;
      }
    });
    io.emit('gameStateUpdate', gameState);
  }
}

function handleDieClick(id) {
  if (gameState.status !== 'PlayerTurn' || gameState.currentPlayerIndex !== 0) return;
  const die = gameState.dice.find(d => d.id === id);
  if (!die || !die.isScoring || die.isLocked) return;

  die.isSelected = !die.isSelected;
  io.emit('gameStateUpdate', gameState);
}

function handleBankOrContinue(action) {
  if (gameState.status !== 'PlayerTurn' || gameState.currentPlayerIndex !== 0) return;
  const selectedDice = gameState.dice.filter(d => d.isSelected && !d.isLocked);
  if (selectedDice.length === 0) return;

  const selectedValues = selectedDice.map(d => d.value);
  const { score, usedDice } = calculateScore(selectedValues);

  if (score === 0 || usedDice.length < selectedValues.length) return;

  gameState.turnScore += score;

  selectedDice.forEach(die => {
    die.isLocked = true;
    die.isSelected = false;
  });

  if (action === 'Bank') {
    endTurn('Bank');
  } else {
    resetDiceState(false);
    io.emit('gameStateUpdate', gameState);
  }
}

async function aiTurn(gameId) {
  const aiPlayer = gameState.players[1];
  if (!aiPlayer) return;
  addToLog(`--- ${aiPlayer.name}'s Turn ---`);

  let currentTurnScore = 0;
  let diceInPlay = DICE_COUNT;
  
  resetDiceState(true);

  while (true) {
    if (gameId !== currentGameId) return; // Exit if game was restarted
    if (gameState.status !== 'AITurn') return; // Exit if no longer AI turn

    await new Promise(res => setTimeout(res, 2000));
    if (gameId !== currentGameId) return;

    const rolledValues = [];
    gameState.dice.forEach((d, i) => {
      if (i < diceInPlay) {
        d.value = Math.floor(Math.random() * 6) + 1;
        d.isLocked = false;
        d.isScoring = false;
        d.isSelected = false;
        rolledValues.push(d.value);
      } else {
        d.isLocked = true;
      }
    });

    addToLog(`${aiPlayer.name} rolls... ${rolledValues.join(', ')}`);
    io.emit('gameStateUpdate', gameState);

    const { score, usedDice } = calculateScore(rolledValues);

    if (score === 0) {
      await new Promise(res => setTimeout(res, 1000));
      if (gameId !== currentGameId) return;
      addToLog(`AI has committed HERESY!`);
      gameState.turnScore = 0;
      await endTurn('Heresy');
      return;
    }

    currentTurnScore += score;
    gameState.turnScore = currentTurnScore;
    addToLog(`${aiPlayer.name} scores ${score} glory. Turn total: ${currentTurnScore}.`);

    let diceToLock = [...usedDice];
    gameState.dice.forEach(d => {
      if (!d.isLocked && diceToLock.includes(d.value)) {
        d.isLocked = true;
        const idx = diceToLock.indexOf(d.value);
        diceToLock.splice(idx, 1);
      }
    });

    diceInPlay -= usedDice.length;
    if (diceInPlay === 0) {
      diceInPlay = DICE_COUNT;
      addToLog("AI has Hot Dice! Rolling again!");
      resetDiceState(true);
    }

    const shouldBank =
      (!aiPlayer.isOnBoard && currentTurnScore >= MIN_SCORE_TO_GET_ON_BOARD) ||
      (aiPlayer.isOnBoard && currentTurnScore >= 400 && diceInPlay <= 3) ||
      (currentTurnScore + aiPlayer.score >= WINNING_SCORE);

    if (shouldBank) {
      await new Promise(res => setTimeout(res, 1000));
      if (gameId !== currentGameId) return;
      addToLog(`${aiPlayer.name} decides to bank its glory.`);
      gameState.turnScore = currentTurnScore;
      await endTurn('Bank');
      return;
    } else {
      addToLog(`${aiPlayer.name} presses the attack!`);
      io.emit('gameStateUpdate', gameState);
    }
  }
}

server.listen(PORT, () => {
  console.log(`Server is listening on port ${PORT}`);
});
