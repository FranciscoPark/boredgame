import type { Rulebook } from '../../ui/gameClient.ts';
import { RuleShot } from '../../ui/RuleShot.tsx';
import { shots } from './shots/index.ts';

/** The No Thanks! rulebook, written fresh for boredgame in both languages. */
export const rulebook: Rulebook = {
  ko: {
    summary: '카드는 벌점이고 칩은 그 벌점을 피하는 돈이에요. 칩을 내고 카드를 넘기거나, 쌓인 칩과 함께 카드를 가져가요. 카드를 모두 가져가면 점수가 가장 낮은 사람이 이겨요.',
    sections: [
      {
        id: 'setup',
        title: '준비',
        body: (
          <>
            <p>3부터 35까지 33장의 카드를 섞고, 그중 9장은 아무도 보지 않고 빼 둬요. 남은 24장만 쓰기 때문에 어떤 숫자가 나올지 아무도 확실히 알 수 없어요.</p>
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
            <RuleShot shots={shots} name="decide-ko" alt="가운데에 남은 카드 더미, 펼쳐진 22, 그 위의 칩 3개가 있어요. 아래에 “가져가면 내 점수가 4점 내려가요.”라는 줄과 사양할게요!, 가져가기 버튼이 있어요.">
              예시의 테오 차례: 22 위에 칩이 3개 쌓였어요. 버튼 위 줄이 가져가면 내 점수가 어떻게 바뀌는지 알려 줘요.
            </RuleShot>
            <RuleShot shots={shots} name="take-ko" alt="테오가 22와 칩 3개를 가져간 뒤의 화면. 다음 카드 9가 펼쳐졌고 다시 테오 차례예요. 아래 테오의 카드는 22, 23, 24가 한 묶음으로 보이고 23, 24는 흐려요.">
              가져가면 22가 23, 24와 이어져 한 연속이 되고(22만 세요), 다음 카드 9를 두고 테오가 다시 골라요.
            </RuleShot>
            <p>칩이 하나도 없으면 사양할 수 없으니 반드시 가져가야 해요. 마지막 카드를 누군가 가져가면 게임이 끝나요.</p>
            <RuleShot shots={shots} name="no-chips-ko" alt="칩이 0개인 차례. 사양할게요! 버튼이 흐리게 잠겨 있고, 아래에 칩이 없어서 가져가야 한다는 안내가 있어요.">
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
            <p>내가 가진 카드의 숫자가 곧 벌점이에요. 다만 숫자가 이어지는 카드(연속)는 그중 가장 낮은 카드 한 장만 세요. 예를 들어 27, 28, 29, 30을 가졌다면 27점뿐이에요.</p>
            <p>손에 남은 칩은 1개당 1점씩 빼 줘요. 이렇게 계산한 합계가 가장 낮은 사람이 이겨요. 합계가 같으면 같은 순위로 함께 이겨요.</p>
            <RuleShot shots={shots} name="game-end-ko" alt="예시의 끝. 빠져 있던 카드 9장이 공개되고, 아래에 테오의 카드 9, 22-23-24, 31과 칩 8개, 62점 빼기 칩 8개 = 54점이 보여요.">
              예시의 끝: 빠져 있던 9장이 공개되고, 테오는 9 + 22 + 31 = 62점에서 칩 8개를 빼 54점이에요. 연속에서 흐린 23, 24는 세지 않아요.
            </RuleShot>
          </>
        ),
      },
      {
        id: 'example',
        title: '예시',
        body: (
          <>
            <p>다섯 명이 하고 있어요. 22가 펼쳐졌어요. 민아는 칩을 1개 올리고 넘기고, 준도 1개, 소라도 1개를 올려요. 이제 카드 위에 칩이 3개예요.</p>
            <p>
              테오는 이미 23과 24를 가지고 있어요. 22를 가져가면 연속이 22, 23, 24가 되어 23점 대신 22점만 세니 오히려 1점이 줄어요. 칩 3개도 받으니 합계가 4점 좋아져요. 테오는 가져가고, 다음 카드 9가
              펼쳐지자 다시 테오가 골라요.
            </p>
            <p>게임이 끝났을 때 테오가 9, 22, 23, 24, 31을 가지고 칩이 8개라면 9 + 22 + 31 = 62점에서 8을 빼서 54점이에요.</p>
          </>
        ),
      },
      {
        id: 'controls',
        title: '화면 사용법',
        body: (
          <ul>
            <li>가운데 판에는 남은 카드 수(뒷면 카드), 지금 나온 카드, 그 위에 쌓인 칩이 보여요.</li>
            <li>
              내 차례가 되면 판 아래에 질문과 함께 두 버튼이 나와요. <b>사양할게요!</b>는 칩 1개를 내고 넘기기, <b>가져가기</b>는 카드와 칩을 모두 가져오기예요. 버튼 위에는 가져가면 내 점수가 얼마나
              바뀌는지 알려 줘요.
            </li>
            <li>칩이 없으면 사양할게요! 버튼이 잠기고 가져가기만 누를 수 있어요.</li>
            <li>판 아래에는 내 칩과 지금 점수가, 그 아래에는 모든 사람의 카드가 연속끼리 묶여 보여요. 연속에서 흐리게 보이는 카드는 점수에 세지 않는 카드예요. 다른 사람의 칩은 물음표로 보여요.</li>
            <li>누군가 카드를 가져가면 잠깐 멈춘 뒤 다음 카드가 펼쳐져요.</li>
            <li>왼쪽 자리 목록은 누구 차례인지와 남은 시간을 보여 줘요. 시간이 다 되거나 자리를 비우면 컴퓨터가 대신 골라요.</li>
            <li>게임이 끝나면 모든 칩과 빠져 있던 9장이 공개되고, 결과 표에 카드 점수와 칩 개수가 함께 나와요.</li>
          </ul>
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
    summary: 'Cards are penalty points and chips are how you dodge them. Pay a chip to pass a card along, or take it with every chip piled on it. When the cards run out, the lowest total wins.',
    sections: [
      {
        id: 'setup',
        title: 'Setup',
        body: (
          <>
            <p>Shuffle the 33 cards numbered 3 to 35 and set 9 aside without anyone looking. Only the other 24 are played, so nobody can be sure which numbers will turn up.</p>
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
            <RuleShot shots={shots} name="decide-en" alt="The table: the face-down pile, the 22 on offer and 3 chips on it. Below, the line “Taking it lowers your total by 4.” and the No thanks! and Take it buttons.">
              Theo’s turn in the example: 3 chips sit on the 22. The line above the buttons says what taking it would do to your total.
            </RuleShot>
            <RuleShot shots={shots} name="take-en" alt="After Theo took the 22 and its 3 chips: the next card, 9, is up and it is Theo’s turn again. Theo’s cards show 22, 23 and 24 as one run with 23 and 24 faded.">
              Taken: the 22 joins 23 and 24 in one run (only 22 counts), and Theo decides again on the next card, a 9.
            </RuleShot>
            <p>With no chips left you cannot say no, so you must take the card. The game ends when somebody takes the last card.</p>
            <RuleShot shots={shots} name="no-chips-en" alt="A turn with no chips: the No thanks! button is greyed out and a line below says you have no chips, so you must take it.">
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
            <p>Each card you hold costs its number in points, except that a run of consecutive numbers counts only its lowest card. Holding 27, 28, 29 and 30 costs just 27.</p>
            <p>Each chip still in your hand takes 1 point off. The lowest total wins; equal totals share the win.</p>
            <RuleShot shots={shots} name="game-end-en" alt="The example’s end: the 9 cards set aside are shown; below, Theo’s cards 9, 22-23-24 and 31, his 8 chips, and 62 minus 8 chips = 54.">
              The example’s end: the 9 cards set aside are shown, and Theo scores 9 + 22 + 31 = 62, minus 8 chips: 54. The faded 23 and 24 in his run do not count.
            </RuleShot>
          </>
        ),
      },
      {
        id: 'example',
        title: 'Example',
        body: (
          <>
            <p>Five players. A 22 turns up. Mina pays a chip, then Jun and Sora do the same: 3 chips now sit on the 22.</p>
            <p>
              Theo already holds 23 and 24. Taking the 22 turns that run into 22, 23, 24, which counts 22 instead of 23, so his cards get 1 point cheaper, and the 3 chips take another 3 off: 4 points
              better in all. He takes it; a 9 is turned up and Theo decides again.
            </p>
            <p>If Theo ends the game with 9, 22, 23, 24 and 31 and 8 chips, he scores 9 + 22 + 31 = 62, minus 8, for 54.</p>
          </>
        ),
      },
      {
        id: 'controls',
        title: 'On screen',
        body: (
          <ul>
            <li>The table in the middle shows how many cards are left (the face-down card), the card on offer and the chips on it.</li>
            <li>
              On your turn a question and two buttons appear under them. <b>No thanks!</b> pays one chip and passes the card on; <b>Take it</b> collects the card and its chips. A line above the
              buttons tells you how your total would change if you take it.
            </li>
            <li>With no chips left, No thanks! is locked and only Take it works.</li>
            <li>Below the table you see your chips and your total so far, then everyone’s cards grouped in runs. Faded cards in a run do not count. Other players’ chips show as a question mark.</li>
            <li>After someone takes a card there is a short pause before the next one turns up.</li>
            <li>The seat list shows whose turn it is and the time left. If the time runs out or you are away, the computer decides for you.</li>
            <li>When the game ends, all chips and the 9 cards set aside are shown, and the results table lists each player’s card points and chips.</li>
          </ul>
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
