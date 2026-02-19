// server.js

const express = require('express');
const http = require('http');
const socketIo = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = socketIo(server);

const PORT = process.env.PORT || 3000;

const WINNING_SCORE = 10000;
const MIN_SCORE_TO_GET_ON_BOARD = 500;
const DICE_COUNT = 6;

let gameState = {};


// Tell Express to serve the static files (HTML, CSS, client-side JS) from the 'public' directory
app.use(express.static('public'));

// This runs when a new player connects
io.on('connection', (socket) => {
  console.log('A user connected with socket ID:', socket.id);

  // --- ADD THIS NEW LISTENER ---
  socket.on('startGame', () => {
    console.log('Received startGame request. Initializing game...');

    // Create the initial game state (this is the "source of truth")
    gameState = {
      players: [
          { id: 0, name: 'Player Commander', score: 0, isOnBoard: false },
          { id: 1, name: 'AI Heretek', score: 0, isOnBoard: false },
      ],
      currentPlayerIndex: 0,
      turnScore: 0,
      dice: Array.from({ length: 6 }, (_, i) => ({ id: i, value: 1, isSelected: false, isLocked: false, isScoring: false })),
      log: ["The battle for glory begins!"],
      status: 'PlayerTurn',
    };

    // Broadcast the brand new game state to EVERYONE connected
    io.emit('gameStateUpdate', gameState);
  });
  // --- END OF NEW LISTENER ---

  socket.on('rollDice', () => {
    // Only Player Commander (id 0) can roll manually
    if (!gameState.players || gameState.status !== 'PlayerTurn') return;
    if (gameState.players[gameState.currentPlayerIndex].id !== 0) return;

    // Check for Hot Dice (all dice locked)
    const diceToRollCount = gameState.dice.filter(d => !d.isLocked).length;
    if (diceToRollCount === 0) {
        gameState.log.unshift("Hot Dice! The Emperor provides! Roll all dice again.");
        // Reset dice for hot dice roll
        gameState.dice = Array.from({ length: 6 }, (_, i) => ({ id: i, value: 1, isSelected: false, isLocked: false, isScoring: false }));
    }

    // Roll the dice
    gameState.dice.forEach(d => {
        if (!d.isLocked) {
             d.value = Math.floor(Math.random() * 6) + 1;
             d.isScoring = false;
             d.isSelected = false;
        }
    });

    // Check for scoring
    const rolledValues = gameState.dice.filter(d => !d.isLocked).map(d => d.value);
    const scoringValues = getScoringValues(rolledValues);

    if (scoringValues.size === 0) {
        gameState.log.unshift(`You rolled: ${rolledValues.join(', ')}... A Farkle! That's HERESY!`);
        setTimeout(() => endTurn('Heresy'), 1500);
    } else {
         gameState.dice.forEach(d => {
            if (!d.isLocked && scoringValues.has(d.value)) {
                d.isScoring = true;
            }
         });
    }

    io.emit('gameStateUpdate', gameState);
  });

  socket.on('holdDie', (id) => {
      if (!gameState.players || gameState.status !== 'PlayerTurn') return;
      if (gameState.players[gameState.currentPlayerIndex].id !== 0) return;

      const die = gameState.dice.find(d => d.id === id);
      if (die && die.isScoring && !die.isLocked) {
          die.isSelected = !die.isSelected;
          io.emit('gameStateUpdate', gameState);
      }
  });

  socket.on('bankScore', () => {
      if (!gameState.players || gameState.status !== 'PlayerTurn') return;
      if (gameState.players[gameState.currentPlayerIndex].id !== 0) return;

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

      endTurn('Bank');
  });

  socket.on('continueTurn', () => {
       if (!gameState.players || gameState.status !== 'PlayerTurn') return;
       if (gameState.players[gameState.currentPlayerIndex].id !== 0) return;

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

       io.emit('gameStateUpdate', gameState);
  });

  socket.on('disconnect', () => {
    console.log('User disconnected with socket ID:', socket.id);
  });
});
  
  // We will add all our game logic here later!


async function endTurn(outcome) {
    const currentPlayer = gameState.players[gameState.currentPlayerIndex];
    let finalTurnScore = 0;

    if (outcome === 'Bank') {
        finalTurnScore = gameState.turnScore;

        if (!currentPlayer.isOnBoard && finalTurnScore < MIN_SCORE_TO_GET_ON_BOARD) {
            gameState.log.unshift(`${currentPlayer.name} failed to meet the minimum glory of ${MIN_SCORE_TO_GET_ON_BOARD}. Their tithe is rejected.`);
            finalTurnScore = 0;
        } else {
            currentPlayer.score += finalTurnScore;
            currentPlayer.isOnBoard = true;
            gameState.log.unshift(`${currentPlayer.name} secures ${finalTurnScore} glory! New total: ${currentPlayer.score}.`);

            if (currentPlayer.score >= WINNING_SCORE) {
                gameState.status = 'Finished';
                gameState.log.unshift(`${currentPlayer.name} has achieved ULTIMATE VICTORY!`);
                io.emit('gameStateUpdate', gameState);
                return;
            }
        }
    } else {
         gameState.log.unshift(`${currentPlayer.name} has committed HERESY! All glory lost for this turn.`);
    }

    gameState.turnScore = 0;
    gameState.dice = Array.from({ length: DICE_COUNT }, (_, i) => ({ id: i, value: 1, isSelected: false, isLocked: false, isScoring: false }));

    gameState.currentPlayerIndex = (gameState.currentPlayerIndex + 1) % gameState.players.length;

    // Check if next player is AI
    const nextPlayer = gameState.players[gameState.currentPlayerIndex];
    if (nextPlayer.id === 1) { // AI
        gameState.status = 'AITurn';
        // Trigger AI turn
        setTimeout(aiTurn, 1500);
    } else {
        gameState.status = 'PlayerTurn';
    }

    io.emit('gameStateUpdate', gameState);
}

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

async function aiTurn() {
    const aiPlayer = gameState.players[1];
    gameState.log.unshift(`--- ${aiPlayer.name}'s Turn ---`);
    io.emit('gameStateUpdate', gameState);

    await executeAILoop();
}

async function executeAILoop() {
    const aiPlayer = gameState.players[1];
    if (gameState.status !== 'AITurn') return;

    await sleep(1500);

    // 1. Determine dice to roll
    let diceToRoll = gameState.dice.filter(d => !d.isLocked);
    if (diceToRoll.length === 0) {
        // Hot Dice logic
         gameState.log.unshift("AI has Hot Dice! Rolling again!");
         gameState.dice = Array.from({ length: 6 }, (_, i) => ({ id: i, value: 1, isSelected: false, isLocked: false, isScoring: false }));
         diceToRoll = gameState.dice;
         io.emit('gameStateUpdate', gameState);
         await sleep(1000);
    }

    // 2. Roll
    diceToRoll.forEach(d => {
        d.value = Math.floor(Math.random() * 6) + 1;
        d.isScoring = false;
        d.isSelected = false;
    });

    const rolledValues = diceToRoll.map(d => d.value);
    gameState.log.unshift(`${aiPlayer.name} rolls... ${rolledValues.join(', ')}`);
    io.emit('gameStateUpdate', gameState);

    await sleep(1000);

    // 3. Score
    const scoringValues = getScoringValues(rolledValues);

    if (scoringValues.size === 0) {
        gameState.log.unshift(`AI rolled a Farkle! HERESY!`);
        await sleep(1000);
        endTurn('Heresy');
        return;
    }

    // AI Selection Strategy: Select ALL scoring dice
    const scoringDice = diceToRoll.filter(d => scoringValues.has(d.value));
    const scoringDiceValues = scoringDice.map(d => d.value);

    const { score, usedDice } = calculateScore(scoringDiceValues);

    // Update state to show selection
    scoringDice.forEach(d => {
        d.isScoring = true;
        d.isSelected = true;
    });

    const turnPoints = score;
    gameState.turnScore += turnPoints;
    gameState.log.unshift(`${aiPlayer.name} scores ${turnPoints} glory. Turn total: ${gameState.turnScore}.`);
    io.emit('gameStateUpdate', gameState);

    await sleep(1000);

    // 4. Decide: Bank or Continue
    let diceLeft = diceToRoll.length - scoringDice.length;
    if (diceLeft === 0) diceLeft = 6; // Hot Dice next turn

    const shouldBank =
        (!aiPlayer.isOnBoard && gameState.turnScore >= MIN_SCORE_TO_GET_ON_BOARD) ||
        (aiPlayer.isOnBoard && gameState.turnScore >= 400 && diceLeft <= 3) ||
        (gameState.turnScore + aiPlayer.score >= WINNING_SCORE);

    if (shouldBank) {
        gameState.log.unshift(`${aiPlayer.name} decides to bank its glory.`);
        scoringDice.forEach(d => d.isLocked = true);
        io.emit('gameStateUpdate', gameState);
        await sleep(1000);
        endTurn('Bank');
    } else {
        gameState.log.unshift(`${aiPlayer.name} presses the attack!`);
        // Lock selected dice
        scoringDice.forEach(d => {
            d.isLocked = true;
            d.isSelected = false;
        });
        io.emit('gameStateUpdate', gameState);
        // Loop again
        await executeAILoop();
    }
}

// --- Game Logic Helper Functions ---

/**
 * Calculates the score of a given set of dice values.
 * @param {number[]} diceValues - An array of numbers representing dice rolls.
 * @returns {{score: number, usedDice: number[]}} - The calculated score and the dice that were used.
 */
function calculateScore(diceValues) {
    let score = 0;
    const counts = [0, 0, 0, 0, 0, 0, 0];
    diceValues.forEach(val => counts[val]++);
    let usedDice = [];
    let remainingValues = [...diceValues];

    remainingValues.sort((a,b) => a - b);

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

/**
 * [BUG FIX 2] Determines which dice values from a roll are part of any scoring combination.
 * @param {number[]} diceValues - An array of numbers representing dice rolls.
 * @returns {Set<number>} - A set of numbers (1-6) that are scoring.
 */
function getScoringValues(diceValues) {
    const scoringDieValues = new Set();
    const counts = [0,0,0,0,0,0,0];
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

server.listen(PORT, () => {
  console.log(`Server is listening on port ${PORT}`);
});