import type { Rulebook } from '../../ui/gameClient.ts';
import { RuleShot } from '../../ui/RuleShot.tsx';
import { shots } from './shots/index.ts';

/** Just One, in our own words. Every rule here is what engine.ts does. */
export const rulebook: Rulebook = {
  ko: {
    summary: '모두가 한 팀이에요. 한 사람이 제시어를 맞히고, 나머지는 한 단어씩 힌트를 써요. 겹친 힌트는 지워져요. 13장의 카드 중 몇 장을 맞히는지가 팀의 점수예요.',
    sections: [
      {
        id: 'setup',
        title: '준비',
        body: (
          <>
            <p>3~7명이 함께해요. 내장 단어 목록에서 카드 13장을 만들어요. 카드 한 장에는 서로 다른 단어 5개가 있어요. 단어 언어(한국어 또는 English)는 방장이 대기실에서 정해요.</p>
            <p>처음 맞히는 사람은 무작위로 정해지고, 카드마다 자리 순서대로 다음 사람에게 넘어가요.</p>
          </>
        ),
      },
      {
        id: 'turn',
        title: '카드 한 장의 진행',
        body: (
          <ol>
            <li>
              <b>번호 고르기.</b> 맞히는 사람은 카드를 보지 못한 채 1~5 중 번호 하나를 골라요. 다른 사람들에게는 그 번호의 단어(제시어)가 보여요.
              <RuleShot shots={shots} name="pick-ko" alt="맞히는 사람 민수의 화면. 뒷면의 번호 카드 1부터 5까지가 놓여 있고, 하나를 고르라는 안내가 있어요.">
                맞히는 사람은 카드를 보지 못한 채 번호 카드 하나를 눌러요.
              </RuleShot>
            </li>
            <li>
              <b>힌트 쓰기.</b> 맞히는 사람을 뺀 모두가 동시에, 서로 보지 않고 힌트를 한 단어씩 써요. 3명일 때는 한 사람이 서로 다른 두 단어를 써요. 힌트를 쓰기 전이라면 누구든 “모르는 단어예요”를 눌러 다른 번호를 고르게 할 수 있어요. 이미 넘긴 번호는 다시 고를 수 없고, 마지막 남은 번호는 넘길 수 없어요.
              <RuleShot shots={shots} name="clue-ko" alt="힌트를 쓰는 사람의 화면. 가운데 제시어 카드에 바다가 보이고, 아래에 한 단어 힌트 칸과 힌트 내기, 모르는 단어예요 버튼이 있어요.">
                힌트를 쓰는 사람에게는 제시어(바다)가 보여요. 한 단어를 써서 내요.
              </RuleShot>
            </li>
            <li>
              <b>힌트 비교.</b> 힌트를 쓴 사람들만 모든 힌트를 봐요. 같은 단어(복수형, 조사, 작은 오타 차이 포함)는 겹친 것 모두가, 제시어와 같거나 제시어를 품은 힌트도 자동으로 지워져 있어요. 자동 판단이 틀렸다면 누구든 지우거나 되살릴 수 있어요. 각자 확인을 누르고, 모두 확인하면 다음으로 넘어가요. 확인한 뒤에는 바꿀 수 없어요.
              <RuleShot shots={shots} name="review-ko" alt="힌트 비교 화면. 파도 두 개는 겹쳐서, 바다들은 제시어를 품어서 지워져 있고 해변만 남아 있어요. 힌트마다 지우기 또는 되살리기 버튼이 있고, 아래 버튼에 힌트 1개 보여 주기라고 쓰여 있어요.">
                예시의 힌트: 겹친 “파도” 둘과 제시어를 품은 “바다들”은 이미 지워져 있어요. 틀렸다면 되살릴 수 있어요.
              </RuleShot>
            </li>
            <li>
              <b>답하기.</b> 맞히는 사람은 남은 힌트만 보고 답을 한 번 쓰거나 넘겨요. 지워진 힌트는 “지워짐”으로만 보여요. 힌트가 하나도 남지 않으면 답하지 않고 카드를 버려요.
              <RuleShot shots={shots} name="guess-ko" alt="민수의 답하기 화면. 힌트 해변 하나만 보이고 나머지 셋은 지워짐으로 표시돼요. 아래에 답 칸과 답하기, 넘기기 버튼이 있어요.">
                맞히는 사람은 남은 힌트(“해변”)만 봐요. 지워진 힌트는 “지워짐”으로만 보여요.
              </RuleShot>
            </li>
            <li>
              <b>판정.</b> 답이 제시어와 글자까지 같으면(대소문자, 띄어쓰기, 문장부호는 무시) 바로 정답이에요. 아니면 힌트를 쓴 사람들이 “맞아요/틀려요”로 판정해요. 다수결이고, 동점이면 화면의 자동 검사(복수형, 조사, 오타 정도의 차이면 정답)를 따라요.
              <RuleShot shots={shots} name="judge-ko" alt="판정 화면. 민수의 답 모래가 제시어 바다와 달라서, 힌트를 쓴 사람들이 맞아요 또는 틀려요를 눌러요.">
                답이 제시어와 글자까지 같지 않으면 힌트를 쓴 사람들이 판정해요.
              </RuleShot>
            </li>
          </ol>
        ),
      },
      {
        id: 'scoring',
        title: '점수와 끝',
        body: (
          <>
            <ul>
              <li>정답: 카드를 얻어요(1점).</li>
              <li>넘김, 또는 힌트가 모두 지워짐: 이 카드만 버려요.</li>
              <li>오답: 이 카드와 더미 맨 위 카드를 함께 버려요. 더미가 비어 있는 마지막 카드에서 틀리면 대신 이미 맞힌 카드 한 장을 잃어요(맞힌 카드가 없으면 더 잃지 않아요).</li>
            </ul>
            <RuleShot shots={shots} name="right-ko" alt="카드 결과 화면. 민수가 바다라고 답해 정답이고, 맞힌 카드가 1장이 되었어요.">
              정답: 팀이 카드를 얻어요. 결과가 잠깐 보인 뒤 다음 카드로 넘어가요.
            </RuleShot>
            <p>더미가 다 떨어지면 끝나요. 모두가 같은 점수(맞힌 카드 수)를 받아요. 13장 모두 완벽, 12장 거의 완벽, 11장 자랑할 만함, 9~10장 아주 좋음, 7~8장 중간, 4~6장 괜찮은 출발, 0~3장 몸풀기예요.</p>
          </>
        ),
      },
      {
        id: 'example',
        title: '예시',
        body: (
          <p>
            5명이 하고, 지금은 민수가 맞혀요. 민수가 3번을 고르자 나머지 4명에게 “바다”가 보여요. 힌트는 “파도”, “파도”, “해변”, “바다들”. 두 “파도”는 서로 겹쳐서 지워지고, “바다들”은 제시어와 같아서 지워져요. 민수는 “해변” 하나만 보고 “바다”라고 답해 정답! 맞힌 카드가 1장이 되고, 더미는 11장이 남아요. 만약 “모래”라고 답했다면 이 카드와 더미 맨 위 카드가 버려져 더미가 10장이 돼요.
          </p>
        ),
      },
      {
        id: 'controls',
        title: '화면 사용법',
        body: (
          <ul>
            <li>맨 위 줄은 몇 번째 카드인지, 맞힌 카드와 남은 더미를 보여 줘요. 점 13개는 맞힌 카드, 버린 카드, 지금 카드, 남은 더미 순이에요.</li>
            <li>맞히는 차례면 번호 카드 1~5 중 하나를 눌러요. 힌트를 쓰는 사람에게는 가운데에 제시어 카드가 보여요.</li>
            <li>힌트 칸에 한 단어를 쓰고 “힌트 내기”를 눌러요(띄어쓰기는 들어가지 않아요). 모르는 단어면 “모르는 단어예요”를 눌러요.</li>
            <li>비교 단계에서는 힌트마다 “지우기/되살리기” 버튼이 있고, 다 봤으면 아래의 확인 버튼을 눌러요.</li>
            <li>맞히는 사람은 답 칸에 쓰고 “답하기”, 또는 “넘기기”를 눌러요. 판정할 때는 “맞아요/틀려요”를 눌러요. 자동 검사가 고른 쪽이 강조되어 있지만, 다른 쪽을 눌러도 돼요.</li>
            <li>카드가 끝나면 잠깐 결과가 나오고, 다음 카드 동안 “지난 카드”에 남아 있어요. 지금까지의 카드는 아래 목록에서 펼쳐 볼 수 있어요.</li>
            <li>왼쪽 자리 목록에서 누구를 기다리는지와 남은 시간을 볼 수 있어요. 시간이 다 되거나 자리를 비우면 컴퓨터가 대신해요. 컴퓨터는 단어마다 준비된 연상어로 힌트를 쓰고, 비교에서는 자동 표시를 그대로 확인해요.</li>
          </ul>
        ),
      },
      {
        id: 'variants',
        title: '이 판에서 바꾼 점',
        body: (
          <ul>
            <li>카드와 단어는 우리가 직접 고른 목록이에요. 매 게임 13장(65단어)을 무작위로 뽑아요.</li>
            <li>겹친 힌트는 화면이 먼저 찾아 지워 두고, 힌트를 쓴 사람들이 함께 고쳐요. 원래 게임에서 다 같이 비교하는 단계예요.</li>
            <li>답은 손으로 쓰는 대신 입력하고, 글자까지 같지 않으면 힌트를 쓴 사람들이 판정해요.</li>
            <li>힌트는 띄어쓰기 없는 한 단어여야 해요. 숫자나 약어도 한 단어로 쳐요.</li>
          </ul>
        ),
      },
    ],
  },
  en: {
    summary: 'Everyone plays as one team. One player guesses a mystery word while the others each write a one-word clue, and matching clues cancel out. Your score is how many of the 13 cards the team gets right.',
    sections: [
      {
        id: 'setup',
        title: 'Setup',
        body: (
          <>
            <p>For 3 to 7 players. Thirteen cards are dealt from the built-in word list, each with five different words. The host picks the language of the words (한국어 or English) in the lobby.</p>
            <p>The first guesser is chosen at random; after each card the next seat in order guesses.</p>
          </>
        ),
      },
      {
        id: 'turn',
        title: 'Playing a card',
        body: (
          <ol>
            <li>
              <b>Pick a number.</b> Without seeing the card, the guesser picks a number from 1 to 5. Everyone else sees the word with that number: the mystery word.
              <RuleShot shots={shots} name="pick-en" alt="Mina’s screen as the guesser: five face-down number cards, 1 to 5, and a line asking her to pick one.">
                The guesser taps a number card without seeing the words.
              </RuleShot>
            </li>
            <li>
              <b>Write clues.</b> All the other players write a one-word clue at the same time, without seeing each other’s. With 3 players, each writes two different words. Before writing, anyone may press “I don’t know this word” to have the guesser pick another number. A number turned down cannot be picked again, and the last number left cannot be turned down.
              <RuleShot shots={shots} name="clue-en" alt="A clue giver’s screen: the mystery word card shows ocean, with a one-word clue box and the Write clue and I don’t know this word buttons below.">
                Clue givers see the mystery word (ocean) and write one word.
              </RuleShot>
            </li>
            <li>
              <b>Compare.</b> Only the clue givers see all the clues. Every copy of a matching clue (counting plurals, endings and small typos) is already struck, and so is any clue that is the mystery word or contains it. If the automatic check got it wrong, anyone can strike or restore a clue. Each giver confirms; when all have confirmed the game moves on. After you confirm you can no longer change anything.
              <RuleShot shots={shots} name="review-en" alt="Comparing clues: both waves are struck as a match and oceans as giving the word away; only beach is left. Each clue has a Strike or Restore button, and the button below reads Show 1 clue.">
                The example’s clues: the two “waves” and “oceans” are struck already. A wrong mark can be restored.
              </RuleShot>
            </li>
            <li>
              <b>Guess.</b> The guesser sees only the clues left (struck ones show as “cancelled”) and makes one guess, or passes. If no clue is left there is no guess and the card is lost.
              <RuleShot shots={shots} name="guess-en" alt="Mina’s guess screen: only the clue beach is shown and the other three read cancelled. Below, a guess box and the Guess and Pass buttons.">
                The guesser sees only the clues left (“beach”); struck ones show as cancelled.
              </RuleShot>
            </li>
            <li>
              <b>Judge.</b> A guess spelled exactly like the word (ignoring case, spaces and punctuation) is right at once. Anything else goes to the clue givers, who press Right or Wrong. The majority decides; on a tie the automatic check decides (right if it is the word with only a plural, ending or typo of difference).
              <RuleShot shots={shots} name="judge-en" alt="Judging: Mina guessed sand, which is not the word ocean, so the clue givers press Right or Wrong.">
                A guess not spelled exactly like the word goes to the clue givers.
              </RuleShot>
            </li>
          </ol>
        ),
      },
      {
        id: 'scoring',
        title: 'Scoring and the end',
        body: (
          <>
            <ul>
              <li>Right: the team wins the card (1 point).</li>
              <li>Pass, or every clue struck: only this card is lost.</li>
              <li>Wrong: this card and the top card of the pile are both lost. On the last card, with the pile empty, a card the team already won is lost instead (nothing more if none was won).</li>
            </ul>
            <RuleShot shots={shots} name="right-en" alt="The card’s outcome: Mina answered ocean, right, and the team has won 1 card.">
              Right: the team wins the card. The outcome shows for a moment, then the next card starts.
            </RuleShot>
            <p>The game ends when the pile runs out. Everyone shares the score (cards won). 13 is perfect, 12 nearly perfect, 11 worth bragging about, 9 to 10 really good, 7 to 8 middle of the road, 4 to 6 a fair start, 0 to 3 a warm-up.</p>
          </>
        ),
      },
      {
        id: 'example',
        title: 'Example',
        body: (
          <p>
            Five players; Mina is guessing. She picks 3, and the other four see “ocean”. The clues are “waves”, “Waves”, “beach” and “oceans”. Both “waves” cancel each other, and “oceans” is the mystery word itself, so it is struck too. Mina sees only “beach” and answers “ocean”: right! The team has 1 card, and 11 are left in the pile. Had she answered “sand”, this card and the top card of the pile would both be lost, leaving 10.
          </p>
        ),
      },
      {
        id: 'controls',
        title: 'On screen',
        body: (
          <ul>
            <li>The top line shows which card this is, the cards won and the pile left. The 13 dots are cards won, cards lost, the card in play and the pile, in that order.</li>
            <li>When you are the guesser, tap one of the number cards 1 to 5. Clue givers see the mystery word card in the middle.</li>
            <li>Type one word in the clue box and press “Write clue” (spaces are not accepted). If you don’t know the word, press “I don’t know this word”.</li>
            <li>While comparing, each clue has a Strike or Restore button; when you are happy, press the confirm button below them.</li>
            <li>The guesser types in the guess box and presses Guess, or presses Pass. Judges press Right or Wrong; the one the automatic check suggests is highlighted, but you can press either.</li>
            <li>After each card the outcome shows for a moment, then stays under “Last card” during the next one. Open the list below to see every card played.</li>
            <li>The seat list on the side shows who the game is waiting for and the time left. If time runs out or you are away, the computer plays for you: it writes a clue from a list of associations for each word and confirms the automatic marks when comparing.</li>
          </ul>
        ),
      },
      {
        id: 'variants',
        title: 'Changes in this version',
        body: (
          <ul>
            <li>The words are our own lists. Each game deals 13 random cards (65 words).</li>
            <li>The screen finds matching clues and strikes them first; the clue givers then correct it together, as everyone would compare easels in the box game.</li>
            <li>Guesses are typed instead of said aloud, and anything not spelled exactly like the word is judged by the clue givers.</li>
            <li>A clue must be a single word with no spaces. Numbers and abbreviations count as one word.</li>
          </ul>
        ),
      },
    ],
  },
};
