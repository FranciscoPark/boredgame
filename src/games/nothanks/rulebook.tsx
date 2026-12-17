import type { Rulebook } from '../../ui/gameClient.ts';
import { RuleShot } from '../../ui/RuleShot.tsx';
import { shots } from './shots/index.ts';

/** The No Thanks! rulebook, written fresh for boredgame in both languages. */
export const rulebook: Rulebook = {
  ko: {
    summary: '카드는 마이너스 점수, 칩은 플러스 점수예요. 칩을 내고 카드를 넘기거나, 쌓인 칩과 함께 카드를 가져가요. 카드를 모두 가져가면 점수가 가장 높은 사람(0에 가장 가까운 사람)이 이겨요.',
    sections: [
      {
        id: 'setup',
        title: '준비',
        body: (
          <>
            <p>−3부터 −35까지 33장의 카드를 섞고, 그중 9장은 아무도 보지 않고 빼 둬요. 남은 24장만 쓰기 때문에 어떤 숫자가 나올지 아무도 확실히 알 수 없어요.</p>
            <p>사람 수에 따라 칩을 나눠 줘요.</p>
            <table>
              <thead>
                <tr>
                  <th>인원</th>
                  <th>한 사람당 칩</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>3~5명</td>
                  <td>11개</td>
                </tr>
                <tr>
                  <td>6명</td>
                  <td>9개</td>
                </tr>
                <tr>
                  <td>7명</td>
                  <td>7개</td>
                </tr>
              </tbody>
            </table>
            <p>내 칩 개수는 나만 알아요. 다른 사람의 칩은 보이지 않아요. 첫 차례는 무작위로 정해지고, 맨 위 카드 한 장을 앞면으로 펼치며 시작해요.</p>
          </>
        ),
      },
      {
        id: 'turn',
        title: '차례',
        body: (
          <>
            <p>차례가 된 사람은 펼쳐진 카드를 보고 둘 중 하나를 해요.</p>
            <ol>
              <li>
                <b>사양하기:</b> 내 칩 1개를 카드 위에 올리고 다음 사람에게 차례를 넘겨요. 카드는 그대로 남고, 위에 칩이 점점 쌓여요.
              </li>
              <li>
                <b>가져가기:</b> 카드와 그 위의 칩을 모두 가져와요. 카드는 내 앞에 앞면으로 놓여 모두가 볼 수 있어요. 그러면 다음 카드가 펼쳐지고, 방금 가져간 사람이 다시 그 카드를 두고 골라요.
              </li>
            </ol>
            <RuleShot shots={shots} name="decide-ko" alt="가운데에 남은 카드 더미, 펼쳐진 −22, 그 옆에 칩 3개가 쌓인 더미와 +3이 있어요. 아래에 “가져가면 내 점수가 4점 올라요”라는 줄과 사양할게요!, 가져가기 버튼이 있어요.">
              예시의 테오 차례: −22 옆에 칩 3개(+3점)가 쌓였어요. 버튼 위 줄이 가져가면 내 점수가 얼마에서 얼마로 바뀌는지 알려 줘요.
            </RuleShot>
            <RuleShot shots={shots} name="take-ko" alt="테오가 −22와 칩 3개를 가져간 뒤의 화면. 다음 카드 −9가 펼쳐졌고 다시 테오 차례예요. 아래 테오의 카드는 −22, −23, −24가 한 묶음으로 보이고 −23, −24는 흐려요.">
              가져가면 −22가 −23, −24와 이어져 한 연속이 되고(−22만 세요), 칩 3개도 테오에게 가요. 다음 카드 −9를 두고 테오가 다시 골라요.
            </RuleShot>
            <p>칩이 하나도 없으면 사양할 수 없으니 반드시 가져가야 해요. 마지막 카드를 누군가 가져가면 게임이 끝나요.</p>
            <RuleShot shots={shots} name="no-chips-ko" alt="칩이 0개인 차례. 질문 대신 칩이 없어서 −22를 가져가야 한다는 줄이 나오고, 사양할게요! 버튼은 흐리게 잠겨 있어요.">
              칩이 없으면 사양할게요! 버튼이 잠기고 가져가기만 누를 수 있어요.
            </RuleShot>
          </>
        ),
      },
      {
        id: 'scoring',
        title: '점수와 승리',
        body: (
          <>
            <p>내가 가진 카드는 적힌 숫자만큼 마이너스예요. −23 카드는 −23점이에요. 다만 숫자가 이어지는 카드(연속)는 그중 0에 가장 가까운 카드 한 장만 세요. 예를 들어 −27, −28, −29, −30을 가졌다면 −27점뿐이에요.</p>
            <p>손에 남은 칩은 1개당 +1점이에요. 카드 점수와 칩 점수를 더한 합계가 가장 높은 사람이 이겨요. 보통 합계는 0보다 작으니 0에 가장 가까운 사람이 이기는 셈이에요. 합계가 같으면 같은 순위로 함께 이겨요.</p>
          </>
        ),
      },
      {
        id: 'example',
        title: '예시',
        body: (
          <>
            <p>다섯 명이 하고 있어요. −22가 펼쳐졌어요. 민아는 칩을 1개 올리고 넘기고, 준도 1개, 소라도 1개를 올려요. 이제 카드 위에 칩이 3개예요.</p>
            <p>
              테오는 이미 −23과 −24를 가지고 있어요. −22를 가져가면 연속이 −22, −23, −24가 되어 −23점 대신 −22점만 세니 오히려 1점이 올라요. 칩 3개(+3점)도 받으니 합계가 4점 좋아져요. 테오는 가져가고,
              다음 카드 −9가 펼쳐지자 다시 테오가 골라요.
            </p>
            <p>게임이 끝났을 때 테오가 −9, −22, −23, −24, −31을 가지고 칩이 8개라면 카드는 (−9) + (−22) + (−31) = −62점, 칩은 +8점이라 합계 −54점이에요.</p>
            <RuleShot shots={shots} name="game-end-ko" alt="예시의 끝. 빠져 있던 카드 9장이 공개되고, 아래에 테오의 카드 −9, −22·−23·−24, −31과 칩 8개, 합계 −54점이 보여요.">
              예시의 끝: 빠져 있던 9장이 공개되고, 테오는 카드 −62점에 칩 +8점을 더해 −54점이에요. 연속에서 흐린 −23, −24는 세지 않아요.
            </RuleShot>
          </>
        ),
      },
      {
        id: 'controls',
        title: '화면 사용법',
        body: (
          <>
            <ul>
              <li>가운데 판에는 남은 카드 수(뒷면 카드), 지금 나온 카드, 그 위에 쌓인 칩이 보여요. 누가 사양하면 그 사람 자리에서 칩 하나가 날아와 더미에 쌓이고, 칩이 12개를 넘으면 맨 위 칩에 개수를 적은 한 더미로 줄여 보여 줘요.</li>
              <li>
                내 차례가 되면 판 아래에 질문과 함께 두 버튼이 나와요. <b>사양할게요!</b>는 칩 1개를 내고 넘기기, <b>가져가기</b>는 카드와 칩을 모두 가져오기예요. 버튼 위에는 가져가면 내 점수가 얼마에서
                얼마로 바뀌는지 알려 줘요. 누가 가져가면 카드와 칩 더미가 그 사람에게 날아가요.
              </li>
              <li>칩이 없으면 사양할게요! 버튼이 잠기고 가져가기만 누를 수 있어요.</li>
              <li>
                키보드가 있으면 내 차례에 <kbd>Space</kbd>(스페이스 바)를 눌러도 사양할 수 있어요. 버튼에 작은 Space 표시가 붙어 있어요. 채팅이나 메시지를 입력하는 중이거나 규칙·메뉴 창이 열려 있을 때는
                반응하지 않고, 꾹 눌러도 한 번만 사양해요. 가져가기는 실수하지 않도록 버튼으로만 할 수 있어요.
              </li>
              <li>판 아래에는 내 칩(칩 모양으로)과 지금 점수가, 그 아래에는 모든 사람의 카드가 연속끼리 묶여 보여요. 연속에서 흐리게 보이는 카드는 점수에 세지 않는 카드예요. 다른 사람의 칩은 물음표로 보여요.</li>
              <li>누군가 카드를 가져가면 잠깐 멈춘 뒤 다음 카드가 펼쳐져요.</li>
              <li>왼쪽 자리 목록은 누구 차례인지와 남은 시간을 보여 줘요. 시간이 다 되거나 자리를 비우면 컴퓨터가 대신 골라요.</li>
              <li>게임이 끝나면 모든 칩과 빠져 있던 9장이 공개되고, 결과 표에 합계와 함께 카드 점수(마이너스)와 칩 점수(플러스)가 나와요. 점수가 높은 사람이 위에 있어요.</li>
            </ul>
            <RuleShot shots={shots} name="pile-ko" alt="−31이 한참 돌아서 칩 14개가 쌓였어요. 칩 더미가 한 묶음으로 줄어 맨 위 칩에 14가 적혀 있고 옆에 +14가 보여요.">
              칩이 많이 쌓이면 한 더미로 줄이고 맨 위 칩에 개수를 적어요. 칩은 플러스 점수라 가져가는 사람에게 +14점이에요.
            </RuleShot>
          </>
        ),
      },
      {
        id: 'variants',
        title: '변형 규칙',
        body: (
          <ul>
            <li>
              <b>칩 개수 공개:</b> 방장이 로비에서 고를 수 있어요. 기본은 원래 규칙대로 비공개이고, 처음 배우는 자리라면 모두의 칩 개수를 보여 줄 수 있어요.
            </li>
            <li>첫 차례는 무작위로 정해요. 동점은 따로 가르지 않고 함께 이겨요. 인원은 원래 게임과 같이 3~7명이에요.</li>
          </ul>
        ),
      },
    ],
  },
  en: {
    summary: 'Cards are minus points and chips are plus points. Pay a chip to pass a card along, or take it with every chip piled on it. When the cards run out, the highest total (the one closest to zero) wins.',
    sections: [
      {
        id: 'setup',
        title: 'Setup',
        body: (
          <>
            <p>Shuffle the 33 cards numbered −3 to −35 and set 9 aside without anyone looking. Only the other 24 are played, so nobody can be sure which numbers will turn up.</p>
            <p>Everyone gets chips by table size:</p>
            <table>
              <thead>
                <tr>
                  <th>Players</th>
                  <th>Chips each</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>3 to 5</td>
                  <td>11</td>
                </tr>
                <tr>
                  <td>6</td>
                  <td>9</td>
                </tr>
                <tr>
                  <td>7</td>
                  <td>7</td>
                </tr>
              </tbody>
            </table>
            <p>Your chip count is yours alone: the others cannot see it. A random player goes first, and the top card is turned face up.</p>
          </>
        ),
      },
      {
        id: 'turn',
        title: 'A turn',
        body: (
          <>
            <p>On your turn, look at the face-up card and do one of two things:</p>
            <ol>
              <li>
                <b>Say no thanks:</b> put one of your chips on the card and the turn moves to the next player. The card stays where it is and the chips on it keep growing.
              </li>
              <li>
                <b>Take it:</b> collect the card and all the chips on it. The card goes face up in front of you for everyone to see. The next card is turned up, and you decide again on that one.
              </li>
            </ol>
            <RuleShot shots={shots} name="decide-en" alt="The table: the face-down pile, the −22 on offer and a pile of 3 chips beside it marked +3. Below, the line “Taking it raises your total by 4” and the No thanks! and Take it buttons.">
              Theo’s turn in the example: 3 chips (+3) sit on the −22. The line above the buttons says what your total would go from and to if you take it.
            </RuleShot>
            <RuleShot shots={shots} name="take-en" alt="After Theo took the −22 and its 3 chips: the next card, −9, is up and it is Theo’s turn again. Theo’s cards show −22, −23 and −24 as one run with −23 and −24 faded.">
              Taken: the −22 joins −23 and −24 in one run (only −22 counts), the 3 chips go to Theo, and he decides again on the next card, a −9.
            </RuleShot>
            <p>With no chips left you cannot say no, so you must take the card. The game ends when somebody takes the last card.</p>
            <RuleShot shots={shots} name="no-chips-en" alt="A turn with no chips: instead of the question, a line says you have no chips so you must take the −22, and the No thanks! button is greyed out.">
              With no chips, No thanks! is locked and only Take it works.
            </RuleShot>
          </>
        ),
      },
      {
        id: 'scoring',
        title: 'Scoring and winning',
        body: (
          <>
            <p>Each card you hold is minus its number: the −23 card scores −23. A run of consecutive numbers counts only its card closest to zero, so holding −27, −28, −29 and −30 scores just −27.</p>
            <p>Each chip still in your hand is +1. Add your cards and chips together: the highest total wins. Totals are usually below zero, so the player closest to zero wins. Equal totals share the win.</p>
          </>
        ),
      },
      {
        id: 'example',
        title: 'Example',
        body: (
          <>
            <p>Five players. A −22 turns up. Mina pays a chip, then Jun and Sora do the same: 3 chips now sit on the −22.</p>
            <p>
              Theo already holds −23 and −24. Taking the −22 turns that run into −22, −23, −24, which counts −22 instead of −23, so his cards go up 1 point, and the 3 chips add +3: 4 points better
              in all. He takes it; a −9 is turned up and Theo decides again.
            </p>
            <p>If Theo ends the game with −9, −22, −23, −24 and −31 and 8 chips, his cards score (−9) + (−22) + (−31) = −62 and his chips +8, for a total of −54.</p>
            <RuleShot shots={shots} name="game-end-en" alt="The example’s end: the 9 cards set aside are shown; below, Theo’s cards −9, −22·−23·−24 and −31, his 8 chips, and a total of −54.">
              The example’s end: the 9 cards set aside are shown, and Theo scores −62 for his cards plus 8 for his chips: −54. The faded −23 and −24 in his run do not count.
            </RuleShot>
          </>
        ),
      },
      {
        id: 'controls',
        title: 'On screen',
        body: (
          <>
            <ul>
              <li>The table in the middle shows how many cards are left (the face-down card), the card on offer and the chips piled on it. When someone says no thanks, a chip flies from their seat onto the pile; past 12 chips the pile becomes one stack with the count on its top chip.</li>
              <li>
                On your turn a question and two buttons appear under them. <b>No thanks!</b> pays one chip and passes the card on; <b>Take it</b> collects the card and its chips. A line above the
                buttons tells you what your total would go from and to if you take it. When someone takes a card, the card and the pile fly to them.
              </li>
              <li>With no chips left, No thanks! is locked and only Take it works.</li>
              <li>
                With a keyboard you can also press <kbd>Space</kbd> on your turn to say no thanks; the button shows a small Space keycap. It does nothing while you are typing in the chat or a message,
                or while the rules or the menu are open, and holding it down passes only once. Taking a card is button-only, so a stray key never takes one.
              </li>
              <li>Below the table you see your chips (as chips) and your total so far, then everyone’s cards grouped in runs. Faded cards in a run do not count. Other players’ chips show as a question mark.</li>
              <li>After someone takes a card there is a short pause before the next one turns up.</li>
              <li>The seat list shows whose turn it is and the time left. If the time runs out or you are away, the computer decides for you.</li>
              <li>When the game ends, all chips and the 9 cards set aside are shown, and the results table lists each player’s total with their card points (minus) and chips (plus), highest first.</li>
            </ul>
            <RuleShot shots={shots} name="pile-en" alt="The −31 went round a long time and 14 chips sit on it. The pile is shown as one stack with 14 on its top chip, and +14 beside it.">
              A big pile shrinks to one stack with the count on its top chip. Chips are plus points: whoever takes the −31 gets +14.
            </RuleShot>
          </>
        ),
      },
      {
        id: 'variants',
        title: 'Variants',
        body: (
          <ul>
            <li>
              <b>Open chip counts:</b> the host can choose this in the lobby. The default keeps chips hidden as in the original; a table of beginners may prefer to see everyone’s count.
            </li>
            <li>The first player is chosen at random. Ties are not broken: tied players share the place. Like the original, the game seats 3 to 7.</li>
          </ul>
        ),
      },
    ],
  },
};
