import type { Rulebook } from '../../ui/gameClient.ts';
import { RuleShot } from '../../ui/RuleShot.tsx';
import { shots } from './shots/index.ts';
import {
  BOARD,
  CARDS,
  CITIES,
  GROUPS,
  ISLAND_FINE,
  KEY_SPACES,
  SAFETY_ROUNDS,
  SALARY,
  SIDE,
  SPACES,
  START_CASH,
  TAX,
  TAX_SPACES,
  TOLL_MULT,
  TRADES_PER_TURN,
  baseToll,
  cityAt,
} from './engine/board.ts';
import { example } from './example.ts';
import { text } from './ui/text.ts';

/** Numbers as the screen shows them (1,500). Every figure below comes from engine/board.ts, so a retuned price list never leaves the rulebook wrong. */
const n = (x: number) => x.toLocaleString('en-US');
/**
 * A number with the Korean particle that fits how it is read: 이/가, 을/를, 과/와, 이에요/예요, 으로/로. Read aloud, a number
 * ends in a vowel when its last digit is 2, 4, 5 or 9 (이, 사, 오, 구), in ㄹ for 1, 7, 8 (일, 칠, 팔), and
 * otherwise in another consonant (삼, 육, or 십, 백, 천, 만 after a 0).
 */
function ko(x: number, particle: '이' | '을' | '과' | '이에요' | '으로'): string {
  const endsOn = x % 10;
  const vowel = [2, 4, 5, 9].includes(endsOn);
  const rieul = [1, 7, 8].includes(endsOn);
  const word = { 이: vowel ? '가' : '이', 을: vowel ? '를' : '을', 과: vowel ? '와' : '과', 이에요: vowel ? '예요' : '이에요', 으로: vowel || rieul ? '로' : '으로' }[particle];
  return n(x) + word;
}
const groupSizes = GROUPS.map((g) => g.length);
const [fewest, most] = [Math.min(...groupSizes), Math.max(...groupSizes)];
const [land, house1, house2, house3, hotel] = TOLL_MULT;

const ex = example;

/** Every golden key card, in the words the screen uses (so the rulebook never drifts from the cards). */
function KeyList({ lang }: { lang: 'ko' | 'en' }) {
  const words = text[lang] as Record<string, string>;
  return (
    <ol className="rules-cards">
      {CARDS.map((_, i) => (
        <li key={i}>
          <strong>{words[`marble.card.${i}`]}</strong> {words[`marble.card.${i}.text`]}
        </li>
      ))}
    </ol>
  );
}

/** World trader rulebook: our own words, matching engine.ts rule for rule. */
export const rulebook: Rulebook = {
  ko: {
    summary: '주사위를 굴려 세계 도시를 사고, 건물을 올려 통행료를 받아요. 누군가 파산하거나 정한 바퀴가 끝나면 게임이 끝나고, 총자산이 가장 많은 사람이 이겨요.',
    sections: [
      {
        id: 'setup',
        title: '준비',
        body: (
          <ul>
            <li>2~6명. 모두 출발 칸에서 현금 {ko(START_CASH, '으로')} 시작해요. 자리는 판마다 무작위로 다시 뽑고, 1번 자리부터 차례대로 해요.</li>
            <li>
              게임판은 {SPACES}칸, 한 변에 {SIDE}칸씩이에요. 네 모서리(출발, 무인도, 사회복지기금, 세계여행), {GROUPS.length}개 색 그룹의 도시 {CITIES.length}곳(한 그룹에 {fewest}~{most}곳), 황금열쇠 {KEY_SPACES.length}칸, 여행세 {TAX_SPACES.length}칸. 땅값은 출발에서 멀어질수록 비싸지고, 서울이 가장 비싸요.
            </li>
            <li>황금열쇠 {CARDS.length}장을 섞어 쌓아 둬요. 순서는 아무도 몰라요.</li>
            <li>방장은 게임 길이를 정해요: 10, 20, 30바퀴, 또는 제한 없음. 다섯 명이면 20바퀴가 한 시간쯤이에요.</li>
            <li>방장은 누가 파산했을 때를 정해요: 바로 끝(기본) 또는 계속하기 (한 명만 남을 때까지).</li>
          </ul>
        ),
      },
      {
        id: 'turn',
        title: '한 차례의 진행',
        body: (
          <ol>
            <li>주사위 두 개를 굴려 합만큼 시계 방향으로 가요. 출발 칸을 지나거나 멈추면 월급 {ko(SALARY, '을')} 받아요.</li>
            <li>
              멈춘 칸을 처리해요.
              <ul>
                <li>
                  주인 없는 도시: 땅값을 내고 살 수 있어요. 사지 않으면 그대로 넘어가요 (경매는 없어요).
                  <RuleShot shots={shots} name="buy-ko" alt="소라가 주인 없는 홍콩에 멈춘 화면. 상자에 땅값과 함께 사기, 넘어가기 버튼이 있어요.">
                    주인 없는 도시에 멈추면 땅값을 내고 살지, 그냥 넘어갈지 골라요.
                  </RuleShot>
                </li>
                <li>
                  내 도시: 건물을 한 단계씩 지을 수 있어요. 집 1채, 2채, 3채, 그다음 호텔. 한 번에 여러 단계도 돼요. 산 차례에는 짓지 못하고, 다음에 다시 멈출 때부터 지어요.
                  <RuleShot shots={shots} name="build-ko" alt="다나가 집 1채가 있는 자기 도시 포르투에 다시 멈춘 화면. 상자에 짓기 버튼과 그만 짓기 버튼이 있어요.">
                    다른 차례에 내 도시에 다시 멈추면 한 단계씩 지을 수 있어요.
                  </RuleShot>
                </li>
                <li>
                  남의 도시: 통행료를 내요. 저당 잡힌 도시는 통행료가 없어요.
                  <RuleShot shots={shots} name="toll-ko" alt={`민아가 ${ko(ex.dice[0], '과')} ${ko(ex.dice[1], '을')} 굴려 준의 오슬로에 멈춘 화면. 오슬로에서 준에게 통행료 ${ko(ex.toll, '을')} 냈다는 줄과(준의 오슬로, 더블린, 빈이 같은 색이에요), 더블이라 다시 굴리라는 안내가 보여요.`}>
                    예시: 준이 오슬로, 더블린, 빈을 모두 가져서 통행료가 두 배({n(ex.toll)})예요. 더블이었으니 민아는 한 번 더 굴려요.
                  </RuleShot>
                </li>
                <li>
                  황금열쇠: 맨 위 카드를 뽑아 적힌 대로 해요. 카드는 맨 아래로 돌아가요. 보관 카드 네 장(무인도 탈출권, VIP 패스, 건축 쿠폰, 마일리지 항공권)은 쓸 때까지 갖고 있어요.
                  <RuleShot shots={shots} name="key-ko" alt="다나가 황금열쇠 칸에 멈춰 길거리 마술사 카드를 뽑은 화면. 50을 받을지, 주사위를 굴려 200을 받거나 100을 낼지 고르는 버튼이 있어요.">
                    황금열쇠 카드에 따라 고를 것이 있으면 상자에 선택 버튼이 나와요.
                  </RuleShot>
                </li>
                <li>여행세: 사회복지기금에 {ko(TAX, '을')} 내요.</li>
              </ul>
            </li>
            <li>더블이 나오면 처리가 끝난 뒤 한 번 더 굴려요. 한 차례에 세 번째 더블이 나오면 움직이지 않고 곧장 무인도로 가요.</li>
            <li>
              키보드가 있으면 굴릴 차례에 <kbd>Space</kbd>(스페이스 바)를 눌러도 굴릴 수 있어요. 버튼에 작은 Space 표시가 붙어 있어요. 더블 뒤의 한 번 더도 다시 눌러야 하고, 사기·짓기·돈 내기·받기 같은 다른 선택에는 반응하지 않아요. 채팅이나 메시지를 입력하는 중이거나 창이 열려 있을 때도 가만히 있어요.
            </li>
            <li>거래하거나 돈을 정리한 뒤 차례를 마쳐요.</li>
          </ol>
        ),
      },
      {
        id: 'spaces',
        title: '모서리 칸',
        body: (
          <ul>
            <li>
              무인도: 멈추면 갇혀요 (그냥 지나가는 건 괜찮아요). 다음 차례부터 기금에 {ko(ISLAND_FINE, '을')} 내고 평소처럼 굴리거나, 탈출권을 쓰거나, 더블을 노려 굴려요. 더블이면 그 수만큼 나가지만 다시 굴리지는 않아요. 세 번째 실패하면 그 수만큼 그냥 나가요. 갇혀 있어도 통행료는 받아요.
              <RuleShot shots={shots} name="island-ko" alt={`무인도에 갇힌 준의 차례. 상자에 기금에 ${ko(ISLAND_FINE, '을')} 내는 버튼과 더블을 노려 굴리는 버튼이 있어요.`}>
                무인도에 갇힌 차례: {ko(ISLAND_FINE, '을')} 내고 평소처럼 굴리거나, 더블을 노려 굴려요.
              </RuleShot>
            </li>
            <li>
              사회복지기금: 벌금, 세금, 일부 황금열쇠 돈이 여기 모여요. 멈추면 모인 돈을 모두 가져가요. 단, 자기 차례가 시작될 때 총자산 혼자 1위였던 사람이 멈추면 국세청이 출동해요(차례 중에 팔거나 저당을 풀어 순위를 낮춰도 소용없어요): 기금은 못 받고, 기금만큼 내야 해요(낸 돈은 기금에 쌓여 다음 사람 몫이 돼요). 1위가 동점이면 평소처럼 가져가요. 낼 돈이 모자라면 다른 빚처럼 팔거나 저당 잡혀 갚아요. 기금 칸과 참가자 목록의 🚨 표시가 지금 국세청이 누구를 지켜보는지 알려 줘요.
            </li>
            <li>
              세계여행: 다음 차례에 주사위 대신 원하는 칸으로 날아가요. 출발을 지나면 월급을 받아요. 여기 멈추면 더블 보너스는 끝나요.
              <RuleShot shots={shots} name="tour-ko" alt="세계여행 칸에 있는 소라의 차례. 게임판에서 상하이 칸을 골랐고, 상자에 상하이로 날아가기 버튼이 있어요.">
                세계여행 다음 차례: 갈 칸을 누르고 날아가기를 눌러요.
              </RuleShot>
            </li>
          </ul>
        ),
      },
      {
        id: 'keys',
        title: '황금열쇠 카드',
        body: (
          <>
            <p>{CARDS.length}장이 한 장씩 있어요. 좋은 카드와 나쁜 카드가 고르게 섞여 있고, 몇 장은 내가 골라요.</p>
            <KeyList lang="ko" />
            <ul>
              <li>보관 카드는 모두에게 보여요 (플레이어 목록의 꼬리표). 쓰고 나면 맨 아래로 돌아가요. 파산하면 들고 있던 카드도 맨 아래로 돌아가요.</li>
              <li>카드로 낼 돈이 모자라면 통행료와 똑같이 건물이나 도시를 팔거나 저당을 잡혀 마련하고, 그래도 모자라면 파산이에요.</li>
              <li>고를 게 없으면 (도시가 없거나, 바꿀 사람이 없거나) 아무 일도 없어요. 보기가 하나뿐이면 바로 그렇게 돼요.</li>
              <li>"가장 부자/가장 가난한 사람"은 총자산으로 따지고, 같으면 내 다음 차례인 사람이에요.</li>
              <li>화면: 뽑은 카드는 게임판 아래 상자에 펼쳐지고, 골라야 하는 카드는 바로 그 아래에 버튼이 나와요. 넓은 화면에서는 카드가 게임판 가운데에 펼쳐지고, 버튼은 오른쪽 상자(창이 좁으면 게임판 아래)에 나와요. 보관 카드는 그 아래 "보관한 카드"에서 써요. 마일리지는 게임판에서 칸을 누른 뒤 날아가요.</li>
            </ul>
          </>
        ),
      },
      {
        id: 'money',
        title: '통행료, 돈 마련, 파산',
        body: (
          <ul>
            <li>통행료 = 땅값 ÷ 10 × 단계별 배수. 땅만 {land}, 집 1채 {house1}, 2채 {house2}, 3채 {house3}, 호텔 {hotel}. 같은 색 도시를 모두 가진 주인은 통행료가 두 배예요.</li>
            <li>건물 팔기: 한 단계씩 은행에 지은 값의 절반에 팔아요.</li>
            <li>저당: 건물 없는 도시를 땅값의 절반에 저당 잡혀요. 저당 잡힌 도시는 통행료가 없어요. 풀 때는 빌린 돈에 10%를 더 내요.</li>
            <li>도시 팔기: 저당을 잡힐 수 있을 때(내 차례, 또는 낼 돈이 있을 때) 도시를 은행에 땅값의 4분의 3에 팔 수 있어요. 건물이 있으면 건물은 지은 값의 절반으로 함께 팔려요. 저당 잡힌 도시는 은행이 빌려준 돈을 빼고 땅값의 4분의 1만 줘요. 판 도시는 다시 은행 땅이 되어, 그 칸에 멈추는 사람이 누구든(판 사람도) 제값에 살 수 있어요.</li>
            <li>
              낼 돈이 모자라면 건물을 팔거나, 저당을 잡히거나, 도시를 은행에 팔아 마련한 뒤 내요. 도시를 모두 은행에 팔아도 모자라면 파산이에요. 모든 건물과 도시를 은행에 정리하고, 그 돈은 빚진 사람에게 순서대로 가요. 도시는 다시 은행 땅이 돼요.
              <RuleShot shots={shots} name="debt-ko" alt={`민아가 통행료 ${ko(ex.toll, '을')} 내야 하는데 현금이 모자란 화면. 모두 정리하면 ${n(ex.raiseAll)}까지 마련할 수 있다는 안내와 하노이 카드의 저당 버튼이 보여요.`}>
                예시: 현금 {ko(ex.cash, '으로')}는 {ko(ex.toll, '을')} 낼 수 없어요. 내 도시 카드를 열어 저당을 잡히거나, 건물이나 도시를 판 뒤 내요.
              </RuleShot>
              <RuleShot shots={shots} name="bankrupt-ko" alt={`소라가 호텔이 있는 취리히에서 통행료 ${ko(baseToll(cityAt('ZRH'), 4), '을')} 내야 하는데, 모두 팔아도 모자라 파산 버튼이 나온 화면.`}>
                도시를 모두 은행에 팔아도 모자라면 파산이에요.
              </RuleShot>
            </li>
          </ul>
        ),
      },
      {
        id: 'trading',
        title: '거래',
        body: (
          <ul>
            <li>내 차례에 (굴리기 전이나 차례를 마치기 전) 다른 한 사람에게 거래를 제안할 수 있어요. 한 차례에 {TRADES_PER_TURN}번까지.</li>
            <li>도시와 현금을 주고받아요. 건물이 있는 도시도 돼요: 건물은 같은 단계 그대로 도시와 함께 새 주인에게 넘어가고, 통행료도 새 주인이 받아요. 저당은 도시와 함께 넘어가요 (저당 잡힌 도시에는 건물이 없어요).</li>
            <li>거래 창과 받은 제안에는 도시마다 건물 단계와 지금 통행료가 나와요. 같은 색 그룹을 모두 가지면 통행료가 두 배가 되는 것도 새 주인을 따라가요.</li>
            <li>
              상대가 받아들이면 바로 바뀌고, 거절하면 아무 일도 없어요.
              <RuleShot shots={shots} name="trade-ko" alt="민아가 받은 거래 제안. 다나가 크라쿠프와 100을 주고 리마를 달라고 했고, 받아들이기와 거절 버튼이 있어요.">
                받은 제안: 주고받는 도시와 현금을 보고 받아들이거나 거절해요.
              </RuleShot>
            </li>
          </ul>
        ),
      },
      {
        id: 'takeover',
        title: '인수 제안',
        body: (
          <ul>
            <li>
              남의 도시에 멈춰 통행료를 치르면 (VIP 패스로 안 냈거나 통행료가 없던 때도) 바로 그 도시를 현금으로 사겠다고 주인에게 제안할 수 있어요. 더블이면 다시 굴리기 전에, 아니면 차례를 마치기 전에 해요. 통행료를 아직 못 냈으면 먼저 내야 해요.
              <RuleShot shots={shots} name="takeover-ko" alt="민아가 다나의 포르투에 멈춰 통행료를 낸 뒤 상자에 나온 인수 제안 카드. 건물, 지금 통행료, 최소 가격이 있고 슬라이더와 −10, +10 버튼, 가격 칸으로 값을 정해요.">
                통행료를 낸 뒤 나오는 인수 제안 카드: 최소 가격에서 시작해요.
              </RuleShot>
            </li>
            <li>가장 낮은 가격은 그 도시의 가치예요: 땅값에 지은 건물 값을 더한 값이고, 저당 잡힌 도시는 저당을 푸는 값만큼 빼요. 가진 현금보다 많이 부를 수는 없어요.</li>
            <li>한 번 멈출 때 한 번만 제안할 수 있고, 이 제안도 한 차례 {TRADES_PER_TURN}번인 거래 제안에 들어가요. 저당 잡힌 도시나 같은 색 그룹을 모두 가진 도시도 제안할 수 있어요.</li>
            <li>
              주인은 팔거나, 거절하거나, 더 높은 값을 한 번 다시 부를 수 있어요. 다시 부르는 값은 처음 제안보다 높고 도시 가치 이상이며, 제안한 사람이 가진 현금 안이어야 해요. 그러면 제안한 사람이 그 값에 사거나 안 사요. 다시 부르기는 한 번뿐이라 흥정이 끝없이 이어지지 않아요.
              <RuleShot shots={shots} name="counter-ko" alt="다나가 받은 민아의 인수 제안. 도시 가치와 제안 값을 비교하는 막대, 팔기와 안 팔아요 버튼, 그리고 가격 다시 부르기 칸이 열려 있어요.">
                받은 인수 제안: 팔거나, 안 팔거나, 한 번 더 높은 값을 불러요.
              </RuleShot>
            </li>
            <li>팔리면 건물과 저당은 도시와 함께 넘어가고, 통행료도 새 주인이 받아요. 거절하면 아무 일도 없고, 같은 곳에 다시 멈추면 또 제안할 수 있어요.</li>
          </ul>
        ),
      },
      {
        id: 'scoring',
        title: '끝과 승리',
        body: (
          <ul>
            <li>누군가 파산하면 게임이 바로 끝나요. 파산한 사람이 꼴찌이고, 나머지는 총자산 순이에요. 결과 화면에 누가 파산해서 끝났는지 나와요.</li>
            <li>방장이 &lsquo;계속하기&rsquo;를 골랐다면 파산한 사람만 빠지고 게임이 계속돼요. 한 명만 남으면 그 사람이 이겨요.</li>
            <li>바퀴 수를 정했다면 마지막 바퀴가 끝날 때 멈추고, 총자산이 가장 많은 사람이 이겨요. 총자산 = 현금 + 도시 땅값 (저당이면 절반) + 지은 건물 값.</li>
            <li>순위: 남은 사람들은 총자산 순, 파산한 사람들은 늦게 파산할수록 위예요. 총자산이 같으면 같은 순위예요.</li>
            <li>제한 없음으로 하는 게임도 {SAFETY_ROUNDS}바퀴가 되면 같은 방법으로 끝나요.</li>
          </ul>
        ),
      },
      {
        id: 'example',
        title: '예시',
        body: (
          <p>
            민아가 {ko(ex.dice[0], '과')} {ko(ex.dice[1], '을')} 굴려 오슬로(땅값 {n(ex.price)})에 멈췄어요. 준이 오슬로에 집 2채를 지어 두었으니 통행료는 {n(ex.price)} ÷ 10 × {ex.mult} = {ko(ex.single, '이에요')}. 그런데 준은 같은 색의 더블린과 빈도 가지고 있어서 두 배인{' '}
            {ko(ex.toll, '이에요')}. 민아의 현금은 {n(ex.cash)}뿐이라 하노이(땅값 {n(BOARD[ex.hanoi].price!)})를 저당 잡혀 {ko(ex.loanHanoi, '을')} 받고 ({n(ex.afterHanoi)}), 리마도 저당 잡혀 {ko(ex.loanLima, '을')} 더 받은 뒤 ({n(ex.afterLima)}) 통행료 {ko(ex.toll, '을')} 내고{' '}
            {ko(ex.left, '이')} 남아요. 더블이었으니 민아는 한 번 더 굴려요.
          </p>
        ),
      },
      {
        id: 'controls',
        title: '화면 사용법',
        body: (
          <ul>
            <li>오른쪽(휴대폰은 게임판 아래) 상자에 지금 할 일과 버튼이 나와요: 주사위 굴리기, 사기, 짓기, 내기, 차례 마치기.</li>
            <li>게임판의 칸을 누르면 그 칸의 카드가 열려요: 땅값, 단계별 통행료, 주인. 내 차례에 내 도시를 열면 건물 팔기, 저당, 저당 풀기 버튼이 있어요. 내 도시 목록에서도 열 수 있어요.</li>
            <li>세계여행에서는 갈 칸을 누르고 날아가기를 눌러요.</li>
            <li>
              말이 도시에 서면 그 도시의 관광지 사진이 잠깐 떠요(도시마다 5장 중 하나, 모두 같은 사진을 봐요). 누르면 바로 닫혀요. 사진은 위키미디어 공용의 자유 라이선스 사진이고, 사진 아래에 찍은 사람과 라이선스가 있어요. 전체 목록: <a href="https://github.com/FranciscoPark/boredgame/blob/main/src/games/marble/sights/CREDITS.md">사진 출처</a>.
            </li>
            <li>거래 버튼으로 상대, 줄 도시, 받을 도시, 현금을 고르고 제안을 보내요. 받은 제안은 상자에 나오고 받아들이기나 거절을 눌러요.</li>
            <li>남의 도시에서 통행료를 치르면 상자에 인수 제안 카드가 나와요. 슬라이더, −10과 +10 버튼, 가격 칸으로 값을 정해 보내요. 받은 인수 제안에는 팔기, 안 팔아요, 가격 다시 부르기 버튼이 있어요.</li>
            <li>도시 칸 아래 숫자는 주인이 없으면 땅값, 있으면 지금 통행료예요. 점은 집, 네모는 호텔이에요. 칸 색은 주인의 색이에요.</li>
            <li>왼쪽(휴대폰은 위쪽) 자리 목록에 누구 차례인지와 남은 시간이 나와요. 시간이 다 되거나 자리를 비우면 컴퓨터가 대신 해요.</li>
          </ul>
        ),
      },
      {
        id: 'variants',
        title: '이 판의 규칙 선택',
        body: (
          <ul>
            <li>게임판, 도시, 카드는 이 게임만의 것이에요. 부루마불처럼 내 땅에 다시 멈출 때 짓고 (색을 다 모으지 않아도 돼요), 모노폴리처럼 색을 다 모으면 통행료가 두 배예요.</li>
            <li>산 차례에는 짓지 못해요. 처음에는 산 자리에서 바로 호텔까지 지을 수 있었는데, 그러면 20바퀴 안에 다섯 명 중 절반이 파산했어요 (컴퓨터끼리 수천 판을 돌려 확인했어요). 원래 부루마불처럼 다시 멈출 때 짓게 하니 파산은 드물어지고 통행료의 긴장감은 그대로예요.</li>
            <li>시작 현금은 {ko(START_CASH, '이에요')}. 처음에는 2,500으로 시작했는데, 그러면 먼저 출발한 사람이 첫 두세 바퀴에 멈추는 도시를 거의 다 살 수 있었어요. 지금은 다 사려고 하면 첫 바퀴나 두 번째 바퀴에 돈이 떨어져서 (첫 두 바퀴에 멈춘 빈 도시의 64~77%쯤만 살 수 있어요) 어디를 살지 골라야 해요. 대신 월급을 {ko(SALARY, '으로')} 올려서 중반에도 돈이 돌아요: 사고, 짓고, 통행료를 내는 일이 멈추지 않아요. 컴퓨터끼리 수천 판을 돌려 보니 20바퀴 안의 파산은 처음보다 늘지 않았어요.</li>
            <li>황금열쇠 칸은 {KEY_SPACES.length}곳뿐이에요 (첫째 변과 셋째 변). 처음에는 6곳이었는데, 나머지 자리에 도시가 들어가서 한 변에 도시가 {CITIES.length / 4}곳씩이에요. 카드는 {CARDS.length}장 그대로예요.</li>
            <li>사지 않은 땅의 경매는 없어요. 다섯 명이 온라인으로 하기에 너무 길어져서예요.</li>
            <li>파산하면 도시는 빚진 사람이 아니라 은행으로 돌아가요. 대신 정리한 돈이 빚진 사람에게 가요.</li>
            <li>무인도 벌금, 세금, 일부 카드는 사회복지기금에 모여요.</li>
          </ul>
        ),
      },
    ],
  },
  en: {
    summary: 'Roll around the world, buy cities, build on them and collect tolls. The game ends when someone goes bankrupt or the round limit runs out, and the richest player wins.',
    sections: [
      {
        id: 'setup',
        title: 'Setup',
        body: (
          <ul>
            <li>2 to 6 players. Everyone starts on Start with {n(START_CASH)} in cash. The seats are drawn at random for every game, and seat 1 goes first.</li>
            <li>
              The board has {SPACES} spaces, {SIDE} to a side: four corners (Start, Desert island, Charity fund, World tour), {CITIES.length} cities in {GROUPS.length} colour groups ({fewest} or {most} cities each), {KEY_SPACES.length} golden key spaces and {TAX_SPACES.length}{' '}
              travel tax spaces. Prices rise the further you go from Start; Seoul is the dearest city.
            </li>
            <li>The {CARDS.length} golden key cards are shuffled into a face-down pile. Nobody knows the order.</li>
            <li>The host picks the length: 10, 20 or 30 rounds, or no limit. With five players 20 rounds take about an hour.</li>
            <li>The host also picks what a bankruptcy does: the game ends (the default) or play on (until one player is left).</li>
          </ul>
        ),
      },
      {
        id: 'turn',
        title: 'Your turn',
        body: (
          <ol>
            <li>Roll two dice and move that many spaces clockwise. Passing or landing on Start pays a {n(SALARY)} salary.</li>
            <li>
              Deal with the space you land on.
              <ul>
                <li>
                  A city nobody owns: you may buy it at its price. If you don’t, nothing happens (there is no auction).
                  <RuleShot shots={shots} name="buy-en" alt="Sora has stopped on Hong Kong, which nobody owns. The box shows its price with Buy and Pass buttons.">
                    Stop on a city nobody owns: buy it at its price, or let it go.
                  </RuleShot>
                </li>
                <li>
                  Your own city: you may build, one step at a time: 1, 2, 3 houses, then a hotel. Several steps at once is fine. Not on the turn you buy it: building starts the next time you land there.
                  <RuleShot shots={shots} name="build-en" alt="Dana has stopped again on Porto, her city with one house. The box has Build and Done building buttons.">
                    Back on your own city on a later turn: build, one step at a time.
                  </RuleShot>
                </li>
                <li>
                  Someone else’s city: pay the toll. A mortgaged city charges nothing.
                  <RuleShot shots={shots} name="toll-en" alt={`Mina rolled ${ex.dice[0]} and ${ex.dice[1]} onto Jun’s Oslo. A line says she paid Jun a toll of ${n(ex.toll)} in Oslo (Jun’s Oslo, Dublin and Vienna share one colour), and the box says to roll again for the doubles.`}>
                    The example: Jun owns Oslo, Dublin and Vienna, so the toll doubles to {n(ex.toll)}. It was a double, so Mina rolls again.
                  </RuleShot>
                </li>
                <li>
                  Golden key: draw the top card and do what it says. It goes back under the pile, except the four keepers (island pass, VIP pass, builder’s coupon, air miles), which you keep until you use them.
                  <RuleShot shots={shots} name="key-en" alt="Dana stopped on a golden key space and drew the street magician card, with buttons to take 50, or roll one die to win 200 or pay 100.">
                    When a golden key card offers a choice, the box shows a button for each option.
                  </RuleShot>
                </li>
                <li>Travel tax: pay {n(TAX)} into the charity fund.</li>
              </ul>
            </li>
            <li>Doubles: once the space is dealt with, roll again. A third doubles in one turn sends you straight to the desert island without moving.</li>
            <li>
              With a keyboard you can also press <kbd>Space</kbd> to roll on your turn; the button shows a small Space keycap. Each roll, including the one after doubles, needs its own press, and Space never answers any other choice (buy, pass, build, pay, accept). It does nothing while you are typing in the chat or a message or while a window is open.
            </li>
            <li>Trade or tidy up your money, then end your turn.</li>
          </ol>
        ),
      },
      {
        id: 'spaces',
        title: 'The corners',
        body: (
          <ul>
            <li>
              Desert island: landing here strands you (passing by is fine). From your next turn, pay {n(ISLAND_FINE)} into the fund and roll as usual, use a pass, or roll for doubles. Doubles move you off by that roll, without a roll again. After the third miss you move off by that roll anyway. You still collect tolls while stranded.
              <RuleShot shots={shots} name="island-en" alt={`Jun’s turn, stranded on the desert island. The box has a button to pay ${n(ISLAND_FINE)} into the fund and one to roll for doubles.`}>
                A turn on the island: pay {n(ISLAND_FINE)} and roll as usual, or roll for doubles.
              </RuleShot>
            </li>
            <li>
              Charity fund: fines, the tax and some golden key payments collect here. Land on it to take the whole fund. Except the tax office: if the one richest player when their turn began (by total worth, with nobody level; selling or lifting a mortgage on the way does not change it) lands here, they take nothing and pay as much as the fund holds, into it, so the pot grows for the next visitor. A tie for first takes the fund as usual. Short of cash, it is a debt like any other: sell or mortgage to pay. The 🚨 on the fund space and in the players list shows who the tax office is watching.
            </li>
            <li>
              World tour: next turn, instead of rolling, fly to any space. Passing Start pays the salary. Landing here ends a doubles run.
              <RuleShot shots={shots} name="tour-en" alt="Sora’s turn at the world tour airport: Shanghai is picked on the board, and the box has a Fly to Shanghai button.">
                The turn after the world tour: tap the space to go to, then Fly.
              </RuleShot>
            </li>
          </ul>
        ),
      },
      {
        id: 'keys',
        title: 'Golden key cards',
        body: (
          <>
            <p>There are {CARDS.length} cards, one of each. Good and bad ones are evenly mixed, and a few let you choose.</p>
            <KeyList lang="en" />
            <ul>
              <li>Kept cards are public (tags in the seat list). Once used they go back under the pile; a player who goes bankrupt puts theirs back under the pile too.</li>
              <li>A card payment you cannot cover works like a toll: sell or mortgage to raise it, and if even that falls short you are bankrupt.</li>
              <li>With nothing to choose from (no city, nobody to swap with) the card does nothing. With only one option it just happens.</li>
              <li>The richest and the poorest are by total worth; on a tie, whoever plays next after you.</li>
              <li>On screen: a drawn card opens in the box under the board, and a card that asks you something shows its buttons right below it. On a wide screen the card opens in the middle of the board instead, and its buttons are in the box on the right (under the board when the window is narrower). Kept cards are played from Your kept cards below it; for air miles, tap a space on the board, then fly.</li>
            </ul>
          </>
        ),
      },
      {
        id: 'money',
        title: 'Tolls, raising money, bankruptcy',
        body: (
          <ul>
            <li>Toll = land price ÷ 10 × the step’s multiplier: land {land}, one house {house1}, two {house2}, three {house3}, hotel {hotel}. An owner of every city in a colour group charges double.</li>
            <li>Selling: building steps go back to the bank one at a time for half what they cost.</li>
            <li>Mortgage: a city without buildings can be mortgaged for half its price. A mortgaged city charges no toll. Lifting it costs the loan plus 10 %.</li>
            <li>Selling a city: whenever you could mortgage (on your turn, or while you owe money) you may sell a city to the bank for three quarters of its price, its buildings going with it at half what they cost. For a mortgaged city the bank keeps its loan, so you get a quarter of the price. The city is then for sale again: whoever lands on it first may buy it at full price, you too.</li>
            <li>
              If you owe more cash than you have, sell buildings, mortgage or sell cities until you can pay, then pay. If even selling every city to the bank falls short, you are bankrupt: everything is sold to the bank, the money goes to whoever you owe, in order, and your cities go back to the bank.
              <RuleShot shots={shots} name="debt-en" alt={`Mina owes a toll of ${n(ex.toll)} and is short of cash. The box says she can raise ${n(ex.raiseAll)} in all, and the card of her city Hanoi is open with its Mortgage button.`}>
                The example: {n(ex.cash)} in cash cannot cover {n(ex.toll)}. Open your city’s card to mortgage it, or sell buildings or the city, then pay.
              </RuleShot>
              <RuleShot shots={shots} name="bankrupt-en" alt={`Sora owes ${n(baseToll(cityAt('ZRH'), 4))} for Zurich with a hotel; even selling everything cannot cover it, and the Declare bankruptcy button shows.`}>
                When even selling every city to the bank is not enough, you are bankrupt.
              </RuleShot>
            </li>
          </ul>
        ),
      },
      {
        id: 'trading',
        title: 'Trading',
        body: (
          <ul>
            <li>On your turn (before you roll, or before you end it) you may make one other player an offer, up to {TRADES_PER_TURN} offers a turn.</li>
            <li>Offers swap cities and cash. A city with buildings can be traded too: the buildings go with it to the new owner at the same level, and so does its toll. A mortgage goes with its city (a mortgaged city has no buildings).</li>
            <li>The offer form and the offer box show each city’s building level and its toll now. Doubling for a whole colour group follows the new owner.</li>
            <li>
              If they accept, the swap happens at once; if they decline, nothing changes.
              <RuleShot shots={shots} name="trade-en" alt="The offer Mina received: Dana gives Kraków and 100 for Lima, with Accept and Decline buttons.">
                An offer you receive: check the cities and cash each side gives, then accept or decline.
              </RuleShot>
            </li>
          </ul>
        ),
      },
      {
        id: 'takeover',
        title: 'Takeover offers',
        body: (
          <ul>
            <li>
              When you stop on someone else’s city and settle the toll (also when the VIP pass let you off, or there was no toll), you may offer its owner cash for that very city. Do it before you roll again after doubles, or before you end your turn. If the toll is still unpaid, pay it first.
              <RuleShot shots={shots} name="takeover-en" alt="The takeover card in Mina’s box after paying the toll on Dana’s Porto: buildings, toll now and the lowest price, with a slider, −10 and +10 buttons and a price box.">
                The takeover card after a toll: it starts at the lowest price.
              </RuleShot>
            </li>
            <li>The lowest price is the city’s value: its price plus what was paid for its buildings, less the cost of lifting its mortgage if it has one. You cannot offer more cash than you have.</li>
            <li>One offer per stop, and it counts toward the {TRADES_PER_TURN} offers a turn. A mortgaged city, or one in a whole colour group, can be offered for too.</li>
            <li>
              The owner sells, declines, or names a higher price once. That price must be above the offer, at least the city’s value, and no more than the proposer’s cash. The proposer then buys at it or not. There is only one counter price, so the haggling always ends.
              <RuleShot shots={shots} name="counter-en" alt="Mina’s takeover offer as Dana sees it: a bar comparing the offer with the city’s value, Sell and Keep it buttons, and the Ask more price picker open.">
                A takeover offer you receive: sell, keep it, or ask more once.
              </RuleShot>
            </li>
            <li>If it sells, the buildings and any mortgage go with the city, and so does its toll. If it is declined, nothing changes; stop there again and you may offer again.</li>
          </ul>
        ),
      },
      {
        id: 'scoring',
        title: 'The end and the winner',
        body: (
          <ul>
            <li>The first bankruptcy ends the game at once. The bankrupt player is last; the others are placed by total worth. The results screen says who went bankrupt.</li>
            <li>If the host chose to play on, a bankrupt player just drops out and play continues. When only one player is left, they win.</li>
            <li>With a round limit, the game stops at the end of the last round and the highest total worth wins. Total worth = cash + city prices (half for a mortgaged one) + what was paid for buildings.</li>
            <li>Places: players still in by total worth, then bankrupt players, the later to fall placed higher. Equal worth shares the place.</li>
            <li>A game with no limit also stops this way after {SAFETY_ROUNDS} rounds.</li>
          </ul>
        ),
      },
      {
        id: 'example',
        title: 'Example',
        body: (
          <p>
            Mina rolls {ex.dice[0]} and {ex.dice[1]} and lands on Oslo (price {n(ex.price)}). Jun has two houses there, so the toll is {n(ex.price)} ÷ 10 × {ex.mult} = {n(ex.single)}, doubled to {n(ex.toll)} because Jun also owns Dublin and Vienna, the rest of the
            group. Mina has only {n(ex.cash)}, so Mina mortgages Hanoi (price {n(BOARD[ex.hanoi].price!)}) for {n(ex.loanHanoi)} (now {n(ex.afterHanoi)}), then Lima for another {n(ex.loanLima)} (now {n(ex.afterLima)}), pays the {n(ex.toll)} and keeps {n(ex.left)}. It was
            doubles, so Mina rolls again.
          </p>
        ),
      },
      {
        id: 'controls',
        title: 'On screen',
        body: (
          <ul>
            <li>The box on the right (below the board on a phone) says what to do now and has the buttons: Roll the dice, Buy, Build, Pay, End turn.</li>
            <li>Tap a space on the board to open its card: price, toll at each step, owner. On your turn your own city’s card has Sell a building, Mortgage and Lift mortgage. Your cities list opens them too.</li>
            <li>At the world tour, tap where you want to go, then Fly.</li>
            <li>
              When a pawn stops on a city, a photo of one of its sights pops up for a moment (one of five per city, the same for everyone); tap it to close it. The photos are freely licensed pictures from Wikimedia Commons, credited under each photo; the full list: <a href="https://github.com/FranciscoPark/boredgame/blob/main/src/games/marble/sights/CREDITS.md">photo credits</a>.
            </li>
            <li>Trade opens a form: pick the player, the cities each side gives and the cash, then send. An offer to you shows in the box with Accept and Decline.</li>
            <li>After a toll on someone else’s city, a takeover card shows in the box: set the price with the slider, −10 and +10 or the price box, then send. A takeover offer to you has Sell, Keep it and Ask more.</li>
            <li>The number on a city is its price while it is for sale and its current toll once owned. Dots are houses, a block is a hotel. A city takes its owner’s colour.</li>
            <li>The seat list (on the left, at the top on a phone) shows whose turn it is and the time left. If the time runs out or you are away, the computer moves for you.</li>
          </ul>
        ),
      },
      {
        id: 'variants',
        title: 'Rule choices in this version',
        body: (
          <ul>
            <li>The board, cities and cards are this game’s own. Building follows Blue Marble (build when you land on your own city again, no full group needed); a full colour group doubles the toll as in Monopoly.</li>
            <li>No building on the turn you buy. At first you could build a hotel on the spot, and half of a five-player table went bankrupt within 20 rounds (checked over thousands of computer games). Building on the next visit, as in the original Blue Marble, makes early bankruptcy rare and keeps the tolls exciting.</li>
            <li>Everyone starts with {n(START_CASH)}. It used to be 2,500, and the first player could buy nearly every city they landed on in the first two or three laps. Now a player who tries to buy everything runs out of cash in the first lap or two (they can pay for some 64 to 77 % of the empty cities they land on in the first two laps), so you choose where to buy. The salary went up to {n(SALARY)} instead, so cash keeps coming in the middle of the game for buying, building and paying tolls. Over thousands of computer games, bankruptcies within 20 rounds are no more common than at first.</li>
            <li>Only {KEY_SPACES.length} golden key spaces (on the first and third sides). There used to be 6; cities fill the other places, {CITIES.length / 4} to a side. The deck still has {CARDS.length} cards.</li>
            <li>No auction for a city nobody buys: with five players online it drags the game out.</li>
            <li>A bankrupt player’s cities go back to the bank, not to the creditor; the creditor gets the money raised instead.</li>
            <li>The island fine, the tax and some cards pay into the charity fund.</li>
          </ul>
        ),
      },
    ],
  },
};
