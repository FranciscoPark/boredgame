import type { Rulebook } from '../../ui/gameClient.ts';

/** 6 nimmt! in our own words. Keep it in step with engine.ts. */
export const rulebook: Rulebook = {
  ko: {
    summary: '카드마다 소머리(벌점)가 있어요. 줄에 여섯 번째 카드를 놓거나 모든 줄보다 낮은 카드를 내면 줄을 가져가며 소머리를 떠안아요. 누군가 목표(기본 66)에 닿으면 소머리가 가장 적은 사람이 이겨요.',
    sections: [
      {
        id: 'setup',
        title: '준비',
        body: (
          <>
            <p>카드는 1부터 104까지 한 장씩 있고, 카드마다 소머리가 있어요.</p>
            <ul>
              <li>55: 소머리 7</li>
              <li>11, 22, 33, 44, 66, 77, 88, 99 (같은 숫자 두 개): 5</li>
              <li>10, 20, … 100 (10의 배수): 3</li>
              <li>5, 15, … 95 (나머지 5의 배수): 2</li>
              <li>그 밖의 카드: 1</li>
            </ul>
            <p>라운드마다 카드를 섞어 모두에게 10장씩 나눠 주고, 4장을 가운데에 한 장씩 펼쳐 네 줄을 시작해요. 남은 카드는 그 라운드에 쓰지 않아요. 2명부터 10명까지 할 수 있어요.</p>
          </>
        ),
      },
      {
        id: 'turn',
        title: '한 턴의 진행',
        body: (
          <ol>
            <li>모두 동시에 손패에서 카드 한 장을 골라 뒷면으로 내요. 한 번 내면 바꿀 수 없어요.</li>
            <li>모두 고르면 카드를 함께 공개하고, 가장 낮은 카드부터 한 장씩 줄에 놓아요.</li>
            <li>카드는 끝 카드가 그 카드보다 낮은 줄 가운데, 끝 카드가 가장 높은 줄(가장 가까운 줄) 끝에 놓여요. 고를 수 없어요.</li>
            <li>그 카드가 그 줄의 여섯 번째 카드가 되면, 낸 사람이 줄에 있던 다섯 장을 가져가고 낸 카드가 그 줄의 새 첫 카드가 돼요.</li>
            <li>낸 카드가 네 줄의 끝 카드보다 모두 낮으면, 낸 사람이 아무 줄이나 하나 골라 가져가고 낸 카드가 그 줄의 새 첫 카드가 돼요. 그동안 다른 카드는 기다려요.</li>
            <li>10턴을 하면 손패가 비고 라운드가 끝나요.</li>
          </ol>
        ),
      },
      {
        id: 'scoring',
        title: '점수와 끝',
        body: (
          <>
            <p>가져간 카드의 소머리를 모두 더해 내 점수에 쌓여요. 낮을수록 좋아요.</p>
            <p>라운드가 끝났을 때 누군가의 합계가 목표(기본 66, 방장이 33이나 100으로 바꿀 수 있어요) 이상이면 게임이 끝나요. 아니면 모두 다음 라운드를 눌러 새로 나눠 받아요.</p>
            <p>게임이 끝나면 소머리가 가장 적은 사람이 이겨요. 같으면 같은 순위예요.</p>
          </>
        ),
      },
      {
        id: 'example',
        title: '예시',
        body: (
          <>
            <p>네 줄의 끝 카드가 12, 27, 48, 73이고, 48 줄에는 이미 다섯 장(30, 33, 41, 45, 48)이 있어요. 세 사람이 각각 8, 29, 50을 냈어요.</p>
            <ol>
              <li>8이 가장 낮아서 먼저 놓아요. 8은 모든 끝 카드보다 낮으니, 8을 낸 사람이 줄을 골라요. 12 줄이 [10, 12]라면 소머리 4(10은 3, 12는 1)를 가져가고 8이 그 줄의 첫 카드가 돼요.</li>
              <li>29는 27 줄 끝에 놓여요(27이 29보다 낮은 끝 카드 중 가장 높아요).</li>
              <li>50은 48 줄의 여섯 번째 카드예요. 낸 사람이 30, 33, 41, 45, 48을 가져가 소머리 3+5+1+2+1 = 12를 받고, 50이 그 줄의 새 첫 카드가 돼요.</li>
            </ol>
          </>
        ),
      },
      {
        id: 'controls',
        title: '화면 사용법',
        body: (
          <ul>
            <li>가운데에 네 줄이 있어요. 줄마다 소머리 합계가 보이고, 맨 끝의 “6” 칸은 다섯 장이 차면 강조돼요. 카드 모서리의 점 개수가 그 카드의 소머리예요.</li>
            <li>아래 내 손패에서 카드를 눌러 고른 뒤, 내기 버튼을 누르면 내요. 다른 사람은 내가 무엇을 냈는지 공개 전까지 몰라요.</li>
            <li>모두 내면 공개된 카드가 이름과 함께 줄 아래에 낮은 순서로 나오고, 한 장씩 놓여요. 줄 아래 한 줄 설명이 방금 무슨 일이 있었는지 알려 줘요.</li>
            <li>내 카드가 모든 줄보다 낮으면 네 줄이 버튼으로 바뀌어요. 가져갈 줄을 누르세요.</li>
            <li>점수판에는 합계와 이번 라운드에 받은 소머리가 보여요. 라운드가 끝나면 표가 나오고, 모두 다음 라운드를 누르면 새로 나눠요.</li>
            <li>왼쪽(휴대폰에서는 위) 자리 목록에서 누구를 기다리는지와 남은 시간을 볼 수 있어요. 시간이 다 되거나 자리를 비우면 컴퓨터가 대신 한 수를 둬요.</li>
          </ul>
        ),
      },
      {
        id: 'variants',
        title: '선택 규칙',
        body: (
          <ul>
            <li>목표 점수: 방장이 33(짧게), 66(기본), 100(길게) 중에서 골라요.</li>
            <li>전략 덱: 원래 규칙의 변형이에요. 1부터 (인원 × 10 + 4)까지만 써요. 예를 들어 5명이면 1~54예요. 모든 카드가 나눠지니 어떤 카드가 남았는지 따져 볼 수 있어요. 10명이면 보통 게임과 같아요.</li>
            <li>그 밖에는 원래 규칙 그대로예요. 낮은 카드로 줄을 고르는 사람이 결정할 때까지 다른 카드는 기다려요.</li>
          </ul>
        ),
      },
    ],
  },
  en: {
    summary: 'Every card carries bullheads (penalty points). Lay the sixth card in a row, or a card lower than every row, and you take a row and its bullheads. When someone reaches the target (66 by default) the fewest bullheads wins.',
    sections: [
      {
        id: 'setup',
        title: 'Setup',
        body: (
          <>
            <p>There is one card of each number from 1 to 104, and each card carries bullheads:</p>
            <ul>
              <li>55: 7 bullheads</li>
              <li>11, 22, 33, 44, 66, 77, 88, 99 (a doubled digit): 5</li>
              <li>10, 20, … 100 (multiples of ten): 3</li>
              <li>5, 15, … 95 (the other multiples of five): 2</li>
              <li>every other card: 1</li>
            </ul>
            <p>Each round the cards are shuffled, everyone gets 10, and four more are laid face up, one per row, to start four rows. The rest sit out the round. 2 to 10 players.</p>
          </>
        ),
      },
      {
        id: 'turn',
        title: 'A turn',
        body: (
          <ol>
            <li>Everyone picks one card from their hand at the same time, face down. A chosen card cannot be taken back.</li>
            <li>When all have chosen, the cards are revealed together and placed one at a time, lowest first.</li>
            <li>A card goes on the end of the row whose last card is the highest one still below it (the closest row). There is no choice.</li>
            <li>If it would be the sixth card of that row, its player takes the five cards and the played card starts the row again.</li>
            <li>If the card is lower than the last card of all four rows, its player picks any row, takes it, and the card starts that row. The other cards wait for that choice.</li>
            <li>After 10 turns the hands are empty and the round ends.</li>
          </ol>
        ),
      },
      {
        id: 'scoring',
        title: 'Scoring and the end',
        body: (
          <>
            <p>The bullheads on every card you take add to your total. Lower is better.</p>
            <p>At the end of a round, if anyone’s total has reached the target (66 by default; the host can choose 33 or 100), the game ends. Otherwise everyone presses Next round and a new round is dealt.</p>
            <p>The fewest bullheads wins. Equal totals share a place.</p>
          </>
        ),
      },
      {
        id: 'example',
        title: 'Example',
        body: (
          <>
            <p>The rows end in 12, 27, 48 and 73, and the 48 row already holds five cards (30, 33, 41, 45, 48). Three players play 8, 29 and 50.</p>
            <ol>
              <li>8 is lowest, so it goes first. It is lower than every row end, so its player chooses a row. Taking the row [10, 12] costs 4 bullheads (10 has 3, 12 has 1), and 8 starts that row.</li>
              <li>29 goes after 27 (27 is the highest row end below 29).</li>
              <li>50 is the sixth card of the 48 row. Its player takes 30, 33, 41, 45 and 48 for 3 + 5 + 1 + 2 + 1 = 12 bullheads, and 50 starts the row again.</li>
            </ol>
          </>
        ),
      },
      {
        id: 'controls',
        title: 'On screen',
        body: (
          <ul>
            <li>The four rows are in the middle. Each shows its bullhead total; the “6” slot at its end lights up once the row holds five cards. The dots in a card’s corner are its bullheads.</li>
            <li>Tap a card in your hand at the bottom to select it, then press Play. Nobody sees what you chose until the reveal.</li>
            <li>When everyone has played, the revealed cards appear under the rows with their players’ names, lowest first, and are placed one by one. The line under the rows says what just happened.</li>
            <li>If your card is lower than every row, the rows turn into buttons: tap the row you take.</li>
            <li>The score list shows each total and this round’s bullheads. At the end of a round a table appears; when everyone presses Next round the cards are dealt again.</li>
            <li>The seat list (on the left, or at the top on a phone) shows who the game is waiting for and the time left. If time runs out or you are away, the computer makes that one move for you.</li>
          </ul>
        ),
      },
      {
        id: 'variants',
        title: 'Options and variants',
        body: (
          <ul>
            <li>Target: the host picks 33 (short), 66 (standard) or 100 (long).</li>
            <li>Tactical deck: a variant from the original rules. Only cards 1 to (players × 10 + 4) are used, for example 1 to 54 with five players, so every card is dealt and you can work out what is still out there. With ten players it is the normal game.</li>
            <li>Everything else is the original game. While a low card’s player chooses a row, the other cards wait.</li>
          </ul>
        ),
      },
    ],
  },
};
