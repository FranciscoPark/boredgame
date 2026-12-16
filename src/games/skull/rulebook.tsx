import type { Rulebook } from '../../ui/gameClient.ts';
import { RuleShot } from '../../ui/RuleShot.tsx';
import { shots } from './shots/index.ts';

/** Skull, in our own words. Checked against the published rules; see `variants` for the choices made here. */
export const rulebook: Rulebook = {
  ko: {
    summary: '꽃 사이에 해골을 숨기고, 해골 없이 원판을 몇 개 뒤집을 수 있는지 걸어요. 도전에 두 번 성공하거나, 마지막까지 원판이 남은 사람이 이겨요.',
    sections: [
      {
        id: 'setup',
        title: '준비',
        body: (
          <>
            <p>3~6명이 해요. 모두 원판 4개를 받아요: 꽃 3개와 해골 1개. 내 원판이 무엇인지는 나만 알아요. 첫 라운드를 시작할 사람은 무작위로 정해요.</p>
            <p>모두 자기 앞에 매트가 하나씩 있어요. 원판은 매트 위에 엎어서 쌓아요.</p>
          </>
        ),
      },
      {
        id: 'turn',
        title: '한 라운드의 진행',
        body: (
          <ol>
            <li>
              <b>첫 원판</b>: 모두 동시에 원판 하나를 골라 엎어서 내 매트에 놓아요.
            </li>
            <li>
              <b>놓기</b>: 시작하는 사람부터 자리 순서대로, 자기 차례에 원판을 하나 더 놓거나 입찰을 시작해요. 손에 원판이 없으면 입찰을 시작해야 해요.
              <RuleShot shots={shots} name="place-ko" alt="모두 첫 원판을 엎어 놓은 매트들과 내 손의 원판. 아래에 원판 놓기 버튼(꽃, 해골)과 입찰 시작 버튼이 있어요.">
                첫 원판을 놓은 뒤 내 차례: 손에서 원판을 하나 더 놓거나, 숫자를 정해 입찰을 시작해요.
              </RuleShot>
            </li>
            <li>
              <b>입찰</b>: 입찰은 “해골 없이 이만큼 뒤집을 수 있다”는 숫자예요. 1부터 모든 매트에 놓인 원판 수까지 부를 수 있어요. 입찰이 시작되면 아무도 원판을 더 놓지 못해요. 자리 순서대로 더 높게 부르거나 패스해요. 패스한 사람은 이번 라운드 입찰에 다시 끼지 못해요.
              <RuleShot shots={shots} name="bid-ko" alt="입찰 중인 화면. 한 사람이 2를 불렀고 한 사람은 패스했어요. 아래에 더 높은 숫자를 고르는 칸과 올리기, 패스 버튼이 있어요.">
                입찰 중: 지금 입찰보다 높게 부르거나 패스해요. 매트에 깔린 원판 수가 최대 입찰이에요.
              </RuleShot>
            </li>
            <li>입찰은 한 사람만 남거나, 누군가 놓인 원판 수 전부를 부르면 끝나요. 최고 입찰자가 도전자가 돼요.</li>
            <li>
              <b>뒤집기</b>: 도전자는 먼저 내 매트의 원판을 위에서부터 모두 뒤집어요(입찰 수에 닿으면 거기서 멈춰요). 그다음 다른 사람의 매트를 골라 맨 위 원판을 하나씩 뒤집어요. 해골이 나오면 바로 실패예요.
              <RuleShot shots={shots} name="flip-ko" alt="도전 중인 화면. 내 매트의 원판과 한 사람의 원판이 꽃으로 뒤집혔고, 다른 매트들을 눌러 뒤집을 수 있어요.">
                도전자가 되면 내 원판이 먼저 저절로 뒤집혀요. 그다음 뒤집을 매트를 하나씩 눌러요.
              </RuleShot>
            </li>
          </ol>
        ),
      },
      {
        id: 'scoring',
        title: '성공, 실패, 승리',
        body: (
          <ul>
            <li>
              <b>성공</b>: 입찰한 수만큼 꽃만 뒤집으면 도전 성공이에요. 도전에 두 번 성공하면 바로 이겨요.
              <RuleShot shots={shots} name="success-ko" alt="꽃 세 개가 뒤집혀 도전에 성공한 화면.">
                입찰한 수만큼 꽃이 나왔어요: 도전 성공!
              </RuleShot>
            </li>
            <li>
              <b>남의 해골</b>을 뒤집으면, 그 해골의 주인이 도전자의 원판 중 하나를 보지 않고 무작위로 가져가 버려요. 버린 원판은 게임에서 빠지고, 무엇이었는지는 도전자만 알아요.
              <RuleShot shots={shots} name="fail-ko" alt="다른 사람의 매트에서 해골이 뒤집혀 도전에 실패한 화면.">
                남의 해골이 나와 실패: 해골의 주인이 내 원판 하나를 무작위로 가져가 버려요.
              </RuleShot>
            </li>
            <li>
              <b>내 해골</b>을 뒤집으면, 도전자가 잃을 원판을 직접 골라요. 이것도 다른 사람은 몰라요.
              <RuleShot shots={shots} name="own-skull-ko" alt="내 매트에서 내 해골이 뒤집힌 화면. 잃을 원판을 고르는 꽃, 해골 버튼이 있어요.">
                내 해골이 나왔어요: 잃을 원판을 직접 골라요.
              </RuleShot>
            </li>
            <li>원판을 모두 잃으면 탈락해요. 마지막까지 원판이 남은 한 사람이 이겨요.</li>
            <li>라운드가 끝나면 모든 원판이 주인에게 돌아가고, 도전자가 다음 라운드를 시작해요. 도전자가 탈락했다면 그 해골의 주인이 시작하고, 자기 해골로 탈락했다면 탈락한 사람이 시작할 사람을 골라요.</li>
            <li>결과 화면은 승자, 남아 있는 사람(도전 성공이 많은 순, 같으면 원판이 많은 순), 늦게 탈락한 사람 순으로 보여 줘요.</li>
          </ul>
        ),
      },
      {
        id: 'example',
        title: '예시',
        body: (
          <>
            <p>
              다섯 명(가, 나, 다, 라, 마)이 첫 원판을 놓았어요. 가가 원판 하나를 더 놓아 매트에 2개, 나머지는 1개씩, 모두 6개가 깔렸어요. 나가 2를 불러 입찰을 시작해요. 다는 패스, 라는 3으로 올리고, 마와 가는 패스, 나도 패스해요. 라가 3개를 뒤집는 도전자예요.
            </p>
            <p>라는 먼저 자기 원판 1개를 뒤집어요: 꽃. 이제 2개 남았어요. 2로 입찰한 나는 아마 꽃을 놓았을 거라 보고 나의 원판을 뒤집어요: 꽃. 마지막으로 가의 맨 위 원판을 뒤집었더니 해골이에요. 실패! 가가 라의 원판 4개 중 하나를 무작위로 가져가 버리고, 라는 원판 3개로 다음 라운드를 시작해요.</p>
          </>
        ),
      },
      {
        id: 'controls',
        title: '화면 사용법',
        body: (
          <ul>
            <li>매트 위쪽의 안내 문장이 지금 누가 무엇을 해야 하는지 알려 줘요. 내 차례이면 강조돼요.</li>
            <li>가운데에 모두의 매트가 있어요. 엎인 원판은 뒷면으로, 뒤집힌 원판은 꽃이나 해골로 보여요. 내 매트에서는 내 원판의 앞면이 점선 테두리와 함께 보여요(나만 보여요). 매트 아래의 점은 도전 성공 수, 숫자는 그 사람이 가진 원판 수예요.</li>
            <li>
              화면 아래 <b>내 손</b>에 아직 놓지 않은 원판이 있어요. 놓을 차례에는 <b>꽃 놓기</b>/<b>해골 놓기</b>를 눌러요.
            </li>
            <li>
              입찰할 때는 <b>−</b>/<b>+</b>로 숫자를 고르고 <b>입찰</b>(또는 <b>올리기</b>)을 눌러요. <b>패스</b>는 이번 라운드 입찰에서 빠지는 거예요.
            </li>
            <li>내 원판은 자동으로 뒤집혀요. 그다음 다른 사람의 매트를 누르면 맨 위 원판이 뒤집혀요.</li>
            <li>내 해골을 뒤집었다면 <b>꽃 버리기</b>/<b>해골 버리기</b>로 잃을 원판을 골라요. 그래서 탈락했다면 다음 라운드를 시작할 사람의 이름을 눌러요.</li>
            <li>왼쪽 자리 목록에서 누구를 기다리는지와 남은 시간을 볼 수 있어요. 시간이 다 되거나 연결이 끊겨 오래 돌아오지 않으면 컴퓨터가 대신 한 수를 둬요.</li>
          </ul>
        ),
      },
      {
        id: 'variants',
        title: '이 판의 선택',
        body: (
          <ul>
            <li>매트는 화면 위 자리로, 매트를 뒤집는 표시는 도전 성공 점으로 대신해요.</li>
            <li>첫 원판은 모두 동시에 고르고, 다 고른 뒤에 함께 보여 줘요(무엇인지는 안 보여요).</li>
            <li>도전자는 내 원판을 위에서부터 뒤집다가 입찰 수에 닿으면 멈춰요.</li>
            <li>남의 해골로 잃는 원판은 서버가 무작위로 골라요. 실제 게임에서 해골 주인이 보지 않고 집는 것과 같아요.</li>
            <li>방장은 승리에 필요한 도전 성공 수를 1, 2(원래 규칙), 3 중에서 고를 수 있어요.</li>
          </ul>
        ),
      },
    ],
  },
  en: {
    summary: 'Hide a skull among your flowers and bid on how many discs you can turn over without meeting a skull. Win two challenges, or be the last player with discs.',
    sections: [
      {
        id: 'setup',
        title: 'Setup',
        body: (
          <>
            <p>For 3 to 6 players. Everyone gets four discs: three flowers and one skull. Only you know which of your discs is which. The first round’s starting player is chosen at random.</p>
            <p>Each player has a mat in front of them. Discs go on the mat face down, in a pile.</p>
          </>
        ),
      },
      {
        id: 'turn',
        title: 'A round',
        body: (
          <ol>
            <li>
              <b>Opening disc</b>: everyone picks one disc at the same time and puts it face down on their mat.
            </li>
            <li>
              <b>Placing</b>: from the starting player, in seat order, each player on their turn either adds one more disc or starts the bidding. A player with no disc left in hand must start the bidding.
              <RuleShot shots={shots} name="place-en" alt="Every mat with its face-down opening disc, and your discs in hand. Below, buttons to place a flower or the skull, and to start the bidding.">
                Your turn after the opening discs: add another disc from your hand, or pick a number and start the bidding.
              </RuleShot>
            </li>
            <li>
              <b>Bidding</b>: a bid says “I can turn over this many discs without a skull”. It is any number from 1 up to the discs on all mats. Once bidding starts, nobody places any more. In seat order each player raises or passes; a player who passes is out of the bidding for the rest of the round.
              <RuleShot shots={shots} name="bid-en" alt="The bidding: one player bid 2 and one passed. Below, a number to choose above the bid, with Raise and Pass buttons.">
                Bidding: raise the bid or pass. The discs on all mats are the highest possible bid.
              </RuleShot>
            </li>
            <li>Bidding ends when only one bidder is left, or when someone bids every disc on the table. The highest bidder is the challenger.</li>
            <li>
              <b>Flipping</b>: the challenger first turns over their own pile from the top (stopping once the bid is reached), then picks other mats and turns over their top disc, one at a time. A skull ends the challenge at once.
              <RuleShot shots={shots} name="flip-en" alt="A challenge: your own disc and one other disc have been turned over, both flowers, and the other mats can be tapped to turn their top disc.">
                As the challenger, your own discs turn over first by themselves. Then tap the mats to turn, one at a time.
              </RuleShot>
            </li>
          </ol>
        ),
      },
      {
        id: 'scoring',
        title: 'Success, failure and winning',
        body: (
          <ul>
            <li>
              <b>Success</b>: turning over as many flowers as the bid wins the challenge. A second successful challenge wins the game on the spot.
              <RuleShot shots={shots} name="success-en" alt="Three flowers turned over: the challenge succeeds.">
                As many flowers as the bid: the challenge succeeds.
              </RuleShot>
            </li>
            <li>
              <b>Someone else’s skull</b>: its owner takes one of the challenger’s discs at random, without looking, and it leaves the game. Only the challenger learns which disc it was.
              <RuleShot shots={shots} name="fail-en" alt="A skull turned over on another player’s mat: the challenge fails.">
                Someone else’s skull: the challenge fails, and its owner takes one of your discs at random.
              </RuleShot>
            </li>
            <li>
              <b>Your own skull</b>: you choose which of your discs to lose. Nobody else learns which.
              <RuleShot shots={shots} name="own-skull-en" alt="Your own skull turned over on your mat, with buttons to choose the disc you lose: a flower or the skull.">
                Your own skull: you choose the disc you lose.
              </RuleShot>
            </li>
            <li>A player who loses their last disc is out. The last player with discs wins.</li>
            <li>After a round every disc goes back to its owner and the challenger starts the next round. If the challenger is out, the skull’s owner starts; if they knocked themselves out with their own skull, they choose who starts.</li>
            <li>The results list the winner, then players still in (more challenges won first, then more discs), then players who are out (the last one out first).</li>
          </ul>
        ),
      },
      {
        id: 'example',
        title: 'Example',
        body: (
          <>
            <p>
              Five players (Ana, Bo, Cy, Di, Ed) have placed their opening discs. Ana adds one more, so there are 6 discs on the table: 2 on Ana’s mat, 1 on each of the others. Bo opens the bidding at 2. Cy passes, Di raises to 3, Ed and Ana pass, and Bo passes too. Di is the challenger and must turn over 3 discs.
            </p>
            <p>Di first turns over their own single disc: a flower. Two to go. Bo bid 2, so Di guesses Bo placed a flower and turns Bo’s disc over: a flower. Last, Di turns over Ana’s top disc: a skull. Failure! Ana takes one of Di’s four discs at random and discards it, and Di starts the next round with three discs.</p>
          </>
        ),
      },
      {
        id: 'controls',
        title: 'On screen',
        body: (
          <ul>
            <li>The line above the mats says who must do what. It is highlighted when the decision is yours.</li>
            <li>The middle shows every mat. Face-down discs show their back; flipped ones show a flower or a skull. On your own mat you see your discs' faces, dimmed (only you see them). Under each mat, the dots count successful challenges and the number is how many discs that player owns.</li>
            <li>
              <b>In your hand</b>, at the bottom, are the discs you have not placed. On your turn press <b>Place a flower</b> or <b>Place your skull</b>.
            </li>
            <li>
              To bid, set the number with <b>−</b> and <b>+</b> and press <b>Bid</b> (or <b>Raise</b>). <b>Pass</b> drops you out of this round’s bidding.
            </li>
            <li>Your own discs turn over by themselves. Then tap another player’s mat to turn over its top disc.</li>
            <li>If you hit your own skull, choose your loss with <b>Lose a flower</b> or <b>Lose your skull</b>. If that knocks you out, press the name of the player who starts the next round.</li>
            <li>The seat list shows who the game is waiting for and the time left. If time runs out, or you are disconnected for a while, the computer makes that one move for you.</li>
          </ul>
        ),
      },
      {
        id: 'variants',
        title: 'Choices in this version',
        body: (
          <ul>
            <li>Mats are the places on screen; instead of flipping a mat over, dots count successful challenges.</li>
            <li>Everyone chooses the opening disc at the same time; the table shows who has placed, never what.</li>
            <li>The challenger turns over their own pile from the top and stops once the bid is reached.</li>
            <li>The disc lost to someone else’s skull is picked at random by the server, the same as its owner drawing one blind.</li>
            <li>The host can set the successful challenges needed to win to 1, 2 (the real game) or 3.</li>
          </ul>
        ),
      },
    ],
  },
};
