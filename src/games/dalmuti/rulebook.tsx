import type { Rulebook } from '../../ui/gameClient.ts';
import { RuleShot } from '../../ui/RuleShot.tsx';
import { shots } from './shots/index.ts';

/** The Great Dalmuti, in our own words. Every rule here is what engine.ts does. */
export const rulebook: Rulebook = {
  ko: {
    summary: '손패를 남보다 빨리 비워서 계급 사다리를 올라가는 게임이에요. 나간 순서가 다음 판의 계급이 되고, 판마다 늦게 나간 사람이 세금을 바쳐요. 정해진 판이 끝났을 때 점수가 가장 많은 사람이 이겨요.',
    sections: [
      {
        id: 'setup',
        title: '준비',
        body: (
          <>
            <p>카드는 80장이에요. 숫자 1부터 12까지, 각 숫자는 그 숫자만큼 들어 있어요 (1은 1장, 12는 12장). 여기에 광대(★) 2장이 더 있어요. 숫자가 낮을수록 좋은 카드예요.</p>
            <ul>
              <li>4명에서 8명까지 할 수 있어요. 5명이 가장 잘 어울려요.</li>
              <li>첫 판 전에 모두 카드를 한 장씩 뽑아요. 낮은 숫자를 뽑은 사람이 높은 계급이에요 (광대는 13으로 쳐요). 같은 숫자가 나오면 그 사람들끼리 다시 뽑아요.</li>
              <li>계급은 위에서부터 큰 달무티, 작은 달무티, 상인(5명 이상일 때 가운데 사람들), 작은 농노, 큰 농노예요. 차례도 이 순서로 돌아요.</li>
              <li>카드를 모두 섞어 큰 달무티부터 한 장씩 돌려 나눠요. 딱 나누어지지 않으면 계급이 높은 사람이 한 장 더 받아요 (6명이면 14·14·13·13·13·13장).</li>
            </ul>
          </>
        ),
      },
      {
        id: 'taxes',
        title: '혁명과 세금',
        body: (
          <>
            <p>카드를 받으면 모두 손패를 확인해요. 이때 광대 두 장을 모두 가진 사람은 원하면 혁명을 외칠 수 있어요.</p>
            <ul>
              <li>혁명: 이번 판은 세금이 없어요.</li>
              <li>대혁명: 큰 농노가 혁명을 외치면 모든 계급이 뒤집혀요. 큰 농노가 큰 달무티, 작은 농노가 작은 달무티가 되는 식이고, 세금도 없어요.</li>
              <li>
                혁명은 선택이에요. 외치지 않으면 평소처럼 세금을 내요.
                <RuleShot shots={shots} name="revolution-ko" alt="판 처음의 화면. 내 손패에 광대 두 장이 있어서 혁명 외치기 버튼과 혁명 없이 확인 버튼이 함께 보여요.">
                  광대 두 장을 받은 테오: 혁명을 외칠지, 외치지 않고 확인할지 골라요.
                </RuleShot>
              </li>
            </ul>
            <p>세금: 큰 농노는 가장 좋은 카드(가장 낮은 숫자) 2장을 큰 달무티에게, 작은 농노는 가장 좋은 카드 1장을 작은 달무티에게 바쳐요. 바치는 카드는 자동으로 정해지고, 광대는 13으로 치기 때문에 바쳐지지 않아요. 그다음 두 달무티는 손패에서 아무 카드나 같은 장수만큼 골라 돌려줘요 (받은 카드를 그대로 돌려줘도 돼요). 바친 사람과 받은 사람만 어떤 카드가 오갔는지 알아요.</p>
            <RuleShot shots={shots} name="tax-ko" alt="세금 단계에서 큰 달무티 민아의 화면. 큰 농노에게서 받은 카드가 안내되고, 손패에서 12 두 장이 골라져 있고 돌려주기 버튼이 켜져 있어요.">
              큰 달무티는 큰 농노의 가장 좋은 카드 두 장을 받고, 돌려줄 카드 두 장을 골라요(여기서는 12 두 장).
            </RuleShot>
          </>
        ),
      },
      {
        id: 'turn',
        title: '한 판의 진행',
        body: (
          <ol>
            <li>큰 달무티가 먼저 내요. 같은 숫자 카드를 원하는 장수만큼 한 묶음으로 내요 (예: 9 세 장).</li>
            <li>다음 사람부터 계급 순서대로, 같은 장수이면서 더 낮은 숫자의 묶음을 내거나 패스해요. 같은 숫자는 낼 수 없어요.</li>
            <li>
              광대는 다른 카드와 함께 내면 그 숫자가 돼요 (7 두 장과 광대 한 장은 7 세 장). 광대만 내면 13이에요. 광대 두 장만 내면 13 두 장이에요.
              <RuleShot shots={shots} name="follow-ko" alt="테오의 차례. 테이블에 준의 10 두 장이 있고, 테오가 6 더미를 한 번 눌러 6 한 장과 광대가 함께 골라졌어요. 내기 버튼이 켜져 있어요.">
                예시의 테오 차례: 10 두 장 위에, 6 한 장과 광대를 함께 내서 6 두 장이 돼요. 쓸 수 없는 더미는 흐리게 꺼져요.
              </RuleShot>
            </li>
            <li>패스해도 그 묶음에서 빠지는 건 아니에요. 다시 차례가 오면 낼 수 있어요.</li>
            <li>
              마지막으로 낸 사람을 뺀 나머지가 모두 잇달아 패스하면 테이블을 치우고, 마지막으로 낸 사람이 새로 먼저 내요. 그 사람이 이미 손패를 다 냈다면 다음 순서의 사람이 먼저 내요.
              <RuleShot shots={shots} name="trick-end-ko" alt="준의 3 두 장 뒤로 모두 패스해서 테이블을 치우는 화면. 계급 목록에 각자 패스가 표시돼요.">
                준의 3 두 장 뒤로 모두 잇달아 패스했어요: 테이블을 치우고 준이 새로 먼저 내요.
              </RuleShot>
            </li>
            <li>손패를 다 낸 사람은 나가고, 차례에서 빠져요. 한 사람만 카드를 들고 남으면 판이 끝나요.</li>
          </ol>
        ),
      },
      {
        id: 'scoring',
        title: '계급, 점수와 끝',
        body: (
          <>
            <p>나간 순서가 다음 판의 계급이에요. 처음 나간 사람이 큰 달무티, 마지막까지 남은 사람이 큰 농노가 돼요.</p>
            <p>나갈 때 아직 카드를 들고 있는 사람 수만큼 점수를 얻어요. 그래서 5명이면 1등 4점, 2등 3점, 3등 2점, 4등 1점, 마지막 0점이에요.</p>
            <RuleShot shots={shots} name="hand-end-ko" alt="판이 끝난 화면. 계급 목록이 나간 순서로 바뀌어 다음 판의 계급과 이번 판 점수를 보여 줘요.">
              판이 끝나면 나간 순서가 다음 판의 계급이 되고, 점수가 더해져요.
            </RuleShot>
            <p>방장이 정한 판 수(3, 5, 8)를 마치면 끝나요. 점수가 가장 많은 사람이 이기고, 점수가 같으면 마지막 판에서 먼저 나간 사람이 앞서요.</p>
          </>
        ),
      },
      {
        id: 'example',
        title: '예시',
        body: (
          <p>5명 게임. 큰 달무티 미나가 11 두 장을 내요. 준은 10 두 장을 내고, 소라는 낼 게 없어 패스해요. 테오는 6 한 장과 광대를 함께 내서 6 두 장이 돼요. 하나와 미나는 패스하고, 준은 아까 냈지만 다시 차례가 와서 3 두 장을 내요. 소라, 테오, 하나, 미나가 모두 잇달아 패스하면 테이블을 치우고 준이 새 묶음을 먼저 내요.</p>
        ),
      },
      {
        id: 'controls',
        title: '화면 사용법',
        body: (
          <ul>
            <li>테이블 위쪽 목록은 계급 순서예요. 계급, 이름, 남은 카드 수, 이번 묶음에서 한 일(낸 카드 또는 패스), 점수가 보여요. 차례인 사람은 강조돼요.</li>
            <li>가운데에는 지금 테이블에 놓인 묶음과 누가 냈는지가 보여요.</li>
            <li>내 손패는 숫자별로 한 더미씩 모여 있고, 오른쪽 위 ×3은 그 숫자를 몇 장 가졌는지예요. 더미를 누를 때마다 한 장씩 더 골라요. 다른 사람의 묶음을 따라 낼 때는 한 번만 눌러도 필요한 장수만큼 골라지고, 모자라면 광대가 채워져요. 내 차례에 어떤 조합에도 쓸 수 없는 더미는 흐리게 꺼져 있어요.</li>
            <li>낼 수 있는 조합이면 내기 버튼이 켜져요. 패스, 선택 취소 버튼도 있어요. 판 처음에는 확인 버튼(광대 두 장이 있으면 혁명 버튼)이, 세금 때는 돌려주기 버튼이 나와요.</li>
            <li>자리 목록의 시계는 남은 시간이에요. 시간이 다 되거나 연결이 끊긴 채 기다림이 끝나면 컴퓨터가 대신 한 수를 둬요.</li>
          </ul>
        ),
      },
      {
        id: 'variants',
        title: '선택한 규칙',
        body: (
          <ul>
            <li>원래 게임에는 정해진 끝이 없어요. 여기서는 공식 규칙서의 선택 점수 규칙(나갈 때 남은 사람 수만큼 점수)을 쓰고 판 수를 정해요.</li>
            <li>첫 판 세금: 기본 규칙대로 첫 판에도 세금을 걷어요. 방장이 끄면 첫 판을 혁명처럼 세금 없이 해요 (규칙서에 있는 선택 규칙).</li>
            <li>광대 두 장만 낸 묶음은 13 두 장으로 쳐요. 규칙서에 따로 없는 경우라 자연스러운 해석을 골랐어요.</li>
            <li>판 처음에 모두 확인을 누르는 단계가 있어요. 누가 광대 두 장을 가졌는지 드러나지 않게 하려고 모두가 같은 단계를 거쳐요.</li>
          </ul>
        ),
      },
    ],
  },
  en: {
    summary: 'Empty your hand faster than everyone else to climb the social ladder. The order you go out sets the ranks for the next hand, and the lowest ranks pay tribute to the highest. After the set number of hands, the most points wins.',
    sections: [
      {
        id: 'setup',
        title: 'Setup',
        body: (
          <>
            <p>There are 80 cards: each number from 1 to 12 appears that many times (one 1, twelve 12s), plus two Jesters (★). Lower numbers are better.</p>
            <ul>
              <li>For 4 to 8 players; 5 is the sweet spot.</li>
              <li>Before the first hand everyone draws a card. The lower your card, the higher your rank (a Jester counts as 13). Players who tie draw again among themselves.</li>
              <li>From the top, the ranks are Greater Dalmuti, Lesser Dalmuti, Merchants (the middle players, with 5 or more), Lesser Peon and Greater Peon. Turns go in that order.</li>
              <li>All cards are shuffled and dealt one at a time starting with the Greater Dalmuti. When they do not divide evenly the higher ranks get one card more (with 6 players: 14, 14, 13, 13, 13, 13).</li>
            </ul>
          </>
        ),
      },
      {
        id: 'taxes',
        title: 'Revolution and taxes',
        body: (
          <>
            <p>After the deal everyone looks at their hand. Whoever holds both Jesters may now call a revolution.</p>
            <ul>
              <li>Revolution: no taxes this hand.</li>
              <li>Greater revolution: when the Greater Peon calls it, every rank flips. The Greater Peon becomes Greater Dalmuti, the Lesser Peon becomes Lesser Dalmuti and so on, and there are no taxes.</li>
              <li>
                Calling is optional. If nobody calls, taxes are paid as usual.
                <RuleShot shots={shots} name="revolution-en" alt="The start of a hand: your hand holds both Jesters, so a Call a revolution button shows next to the button to go on without one.">
                  Theo was dealt both Jesters: call a revolution, or confirm without one.
                </RuleShot>
              </li>
            </ul>
            <p>Taxes: the Greater Peon hands their two best cards (lowest numbers) to the Greater Dalmuti, and the Lesser Peon hands their best card to the Lesser Dalmuti. The cards paid are chosen automatically; a Jester counts as 13 here, so it is never paid. Then each Dalmuti gives back the same number of cards of their choice (even the ones they just got). Only the two players in each exchange see which cards changed hands.</p>
            <RuleShot shots={shots} name="tax-en" alt="Taxes, seen by Mina, the Greater Dalmuti: a line names the cards the Greater Peon paid, two 12s are selected in her hand and the Give back button is on.">
              The Greater Dalmuti receives the Greater Peon’s two best cards and picks two to give back (here two 12s).
            </RuleShot>
          </>
        ),
      },
      {
        id: 'turn',
        title: 'Playing a hand',
        body: (
          <ol>
            <li>The Greater Dalmuti leads: any number of cards of one number, as one set (say, three 9s).</li>
            <li>In rank order, each next player either plays a set of the same size with a lower number, or passes. An equal number is not enough.</li>
            <li>
              A Jester played with other cards takes their number (two 7s and a Jester are three 7s). A Jester on its own is a 13; two Jesters on their own are a pair of 13s.
              <RuleShot shots={shots} name="follow-en" alt="Theo’s turn. Jun’s two 10s are on the table; one tap on Theo’s 6 picked the 6 and a Jester together, and the Play button is on.">
                Theo’s turn in the example: a 6 with a Jester counts as two 6s, lower than the two 10s. Piles that fit no play are greyed out.
              </RuleShot>
            </li>
            <li>Passing does not take you out of the trick: when your turn comes round again you may play.</li>
            <li>
              When everyone except the last player to play has passed in a row, the table is cleared and that player leads a new set. If they have already gone out, the next player in order leads.
              <RuleShot shots={shots} name="trick-end-en" alt="Everyone passed after Jun’s two 3s, and the table is being cleared. The rank list shows each pass.">
                Everyone else passed in a row after Jun’s two 3s: the table is cleared and Jun leads again.
              </RuleShot>
            </li>
            <li>A player who plays their last card goes out and is skipped from then on. When only one player still holds cards, the hand ends.</li>
          </ol>
        ),
      },
      {
        id: 'scoring',
        title: 'Ranks, points and the end',
        body: (
          <>
            <p>The order of going out is the next hand’s ranking: first out becomes Greater Dalmuti, the player left holding cards becomes Greater Peon.</p>
            <p>When you go out you score one point for every player still holding cards. With 5 players that is 4, 3, 2, 1 and 0 points.</p>
            <RuleShot shots={shots} name="hand-end-en" alt="The end of a hand: the rank list now follows the order of going out, the next hand’s ranks, with each player’s points.">
              When the hand ends, the order of going out becomes the next hand’s ranks and the points are added.
            </RuleShot>
            <p>The game ends after the host’s number of hands (3, 5 or 8). The most points wins; on equal points, whoever went out earlier in the last hand places higher.</p>
          </>
        ),
      },
      {
        id: 'example',
        title: 'Example',
        body: (
          <p>Five players. Mina, the Greater Dalmuti, leads two 11s. Jun plays two 10s; Sora has nothing that fits and passes. Theo plays a 6 with a Jester, which counts as two 6s. Hana and Mina pass. Jun has played already, but it is his turn again and he plays two 3s. Sora, Theo, Hana and Mina all pass in a row, the table is cleared, and Jun leads the next set.</p>
        ),
      },
      {
        id: 'controls',
        title: 'On screen',
        body: (
          <ul>
            <li>The list at the top of the table is the rank order: title, name, cards left, what each player did in this trick (their set or a pass) and points. The player whose turn it is stands out.</li>
            <li>The middle shows the set on the table and who played it.</li>
            <li>Your hand is grouped into one pile per number; the ×3 in the corner is how many of that number you hold. Each tap on a pile picks one more card of it. When following someone’s set, one tap picks exactly the size the table asks for, topped up with Jesters if you are short. On your turn, piles that cannot be part of any legal set are greyed out.</li>
            <li>The Play button lights up when your choice is a legal set. Pass and Clear sit next to it. At the start of a hand you get a Ready button (and a revolution button if you hold both Jesters); during taxes a Dalmuti gets the Give back button.</li>
            <li>A clock on the seat list is the time left. If it runs out, or you are disconnected and the wait ends, the computer makes that one move for you.</li>
          </ul>
        ),
      },
      {
        id: 'variants',
        title: 'Rule choices',
        body: (
          <ul>
            <li>The original game has no fixed end. We use the rulebook’s optional scoring (one point per player still in when you go out) over a set number of hands.</li>
            <li>First-hand taxes: on by default, as in the standard rules. The host can turn them off, which treats the first deal as a revolution (an optional rule from the rulebook).</li>
            <li>Two Jesters on their own count as a pair of 13s; the rulebook does not cover this case, so we chose the plain reading.</li>
            <li>Every hand starts with everyone pressing Ready. Making everyone take the same step keeps it secret who holds both Jesters.</li>
          </ul>
        ),
      },
    ],
  },
};
