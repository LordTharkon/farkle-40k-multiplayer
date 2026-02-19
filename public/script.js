const socket = io();

// --- DOM Elements ---
let dom = {};

socket.on('connect', () => {
    console.log('Connected to server! My socket ID is', socket.id);
});

socket.on('gameStateUpdate', (serverState) => {
    console.log("Received game state:", serverState);
    renderGame(serverState);
});

document.addEventListener('DOMContentLoaded', () => {
    dom = {
        diceContainer: document.getElementById('dice-container'),
        turnScore: document.getElementById('turn-score'),
        startGameBtn: document.getElementById('start-game-btn'),
        rollBtn: document.getElementById('roll-btn'),
        bankBtn: document.getElementById('bank-btn'),
        continueBtn: document.getElementById('continue-btn'),
        gameLog: document.getElementById('game-log'),
        loadingIndicator: document.getElementById('loading-indicator'),
        gameOverScreen: document.getElementById('game-over-screen'),
        winnerMessage: document.getElementById('winner-message'),
        restartBtn: document.getElementById('restart-btn'),
        playerScoreCards: [
            document.getElementById('player-0-score-card'),
            document.getElementById('player-1-score-card')
        ],
        playerScores: [
            document.getElementById('player-0-score'),
            document.getElementById('player-1-score')
        ],
        playerOnBoardStatus: [
            document.getElementById('player-0-on-board'),
            document.getElementById('player-1-on-board')
        ]
    };

    // Event Listeners
    dom.startGameBtn.addEventListener('click', () => socket.emit('startGame'));
    dom.restartBtn.addEventListener('click', () => socket.emit('startGame'));
    dom.rollBtn.addEventListener('click', () => socket.emit('rollDice'));
    dom.bankBtn.addEventListener('click', () => socket.emit('bankScore'));
    dom.continueBtn.addEventListener('click', () => socket.emit('continueTurn'));
});

function renderGame(state) {
    // 1. Scores & Players
    state.players.forEach((player, i) => {
        dom.playerScores[i].textContent = player.score;
        if (player.isOnBoard) {
            dom.playerOnBoardStatus[i].textContent = 'Tithe Paid';
            dom.playerOnBoardStatus[i].classList.add('on');
        } else {
            dom.playerOnBoardStatus[i].textContent = 'Awaiting First Tithe';
            dom.playerOnBoardStatus[i].classList.remove('on');
        }
        
        // Active Player Highlight
        if (i === state.currentPlayerIndex) {
            dom.playerScoreCards[i].classList.add('active-player');
        } else {
            dom.playerScoreCards[i].classList.remove('active-player');
        }
    });

    dom.turnScore.textContent = state.turnScore;

    // 2. Dice
    dom.diceContainer.innerHTML = '';
    state.dice.forEach(die => {
        const dieEl = document.createElement('div');
        dieEl.className = 'die';
        dieEl.textContent = die.value;
        dieEl.dataset.id = die.id;

        if (die.isLocked) dieEl.classList.add('locked');
        if (die.isScoring) dieEl.classList.add('scoring');
        if (die.isSelected) dieEl.classList.add('selected');

        // Click handler (only for current player and if scoring/unlocked)
        if (state.status === 'PlayerTurn' && state.players[state.currentPlayerIndex].id === 0) {
             dieEl.addEventListener('click', () => socket.emit('holdDie', die.id));
        }
        dom.diceContainer.appendChild(dieEl);
    });

    // 3. Controls
    const isPlayerTurn = state.status === 'PlayerTurn';
    const isMyTurn = isPlayerTurn && state.players[state.currentPlayerIndex].id === 0;
    const hasSelectedDice = state.dice.some(d => d.isSelected);

    dom.startGameBtn.style.display = state.status === 'NotStarted' ? 'block' : 'none';
    dom.gameOverScreen.style.display = state.status === 'Finished' ? 'flex' : 'none';

    if (state.status === 'Finished') {
         const winner = state.players.find(p => p.score >= 10000);
         if (winner) {
             dom.winnerMessage.textContent = `${winner.name} has achieved ULTIMATE VICTORY!`;
         }
    }

    const showControls = isMyTurn;
    dom.rollBtn.style.display = showControls ? 'block' : 'none';
    dom.bankBtn.style.display = showControls ? 'block' : 'none';
    dom.continueBtn.style.display = showControls ? 'block' : 'none';

    if (showControls) {
        const canRoll = !state.dice.every(d => d.isLocked || d.isSelected);
        dom.rollBtn.disabled = hasSelectedDice || !canRoll;
        dom.bankBtn.disabled = !hasSelectedDice;
        dom.continueBtn.disabled = !hasSelectedDice;
    }

    // 4. Logs
    dom.gameLog.innerHTML = '';
    // state.log is [Latest, Older, ...]
    // We appendChild to maintain order in DOM: [Latest, Older, ...]
    // CSS column-reverse will show Latest at Bottom.
    state.log.forEach(entry => {
        const li = document.createElement('li');
        
        if (entry.includes('AI')) {
            li.className = 'source-ai';
        } else if (entry.includes('HERESY')) {
             li.className = 'source-game-heresy';
        } else if (entry.includes('secures') || entry.includes('glory')) {
             li.className = 'source-game-glory';
        }

        li.textContent = entry;
        dom.gameLog.appendChild(li);
    });
    
    // 5. Loading Indicator
    dom.loadingIndicator.style.display = state.status === 'AITurn' ? 'block' : 'none';
}
