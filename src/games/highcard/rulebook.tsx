import type { Rulebook } from '../../ui/gameClient.ts';

/** The sample's rulebook: the shape every game's rulebook follows (the required sections, in both languages). */
export const rulebook: Rulebook = {
  ko: {
    summary: '가장 높은 카드를 낸 사람이 1점. 정해진 판 수가 끝났을 때 점수가 가장 많은 사람이 이겨요. 게임 틀을 확인하기 위한 개발용 예제예요.',
    sections: [
      {
        id: 'setup',
        title: '준비',
        body: <p>1부터 60까지 카드를 섞어서, 방장이 정한 판 수(3, 5, 7)만큼 모두에게 나눠 줘요. 손패는 나만 볼 수 있어요.</p>,
      },
      {
        id: 'turn',
        title: '한 판의 진행',
        body: (
          <ol>
            <li>모두 동시에 손패에서 카드 한 장을 골라요. 고른 카드는 공개될 때까지 아무도 몰라요.</li>
            <li>마지막 사람이 고르면 모든 카드가 함께 공개돼요.</li>
            <li>잠깐 보여준 뒤, 가장 높은 카드를 낸 사람이 1점을 얻고 다음 판으로 넘어가요.</li>
          </ol>
        ),
      },
      {
        id: 'scoring',
        title: '점수와 끝',
        body: <p>정해진 판 수를 모두 하면 끝나요. 점수가 가장 많은 사람이 이기고, 점수가 같으면 함께 이겨요.</p>,
      },
      {
        id: 'example',
        title: '예시',
        body: <p>세 명이 각각 12, 47, 30을 냈어요. 47이 가장 높으니 47을 낸 사람이 1점을 얻어요. 세 장 모두 버려져요.</p>,
      },
      {
        id: 'controls',
        title: '화면 사용법',
        body: (
          <ul>
            <li>화면 아래의 내 손패에서 카드를 누르면 그 카드를 내요. 한 번 내면 바꿀 수 없어요.</li>
            <li>다른 사람이 고르면 그 자리에 뒷면 카드가 보여요. 숫자는 모두 고른 뒤에 공개돼요.</li>
            <li>왼쪽 자리 목록에서 누구를 기다리는지, 남은 시간이 얼마인지 볼 수 있어요.</li>
          </ul>
        ),
      },
    ],
  },
  en: {
    summary: 'The highest card scores a point. After the last trick the most points wins. A developer sample that exercises the game framework.',
    sections: [
      {
        id: 'setup',
        title: 'Setup',
        body: <p>Cards 1 to 60 are shuffled and everyone gets as many as the host's number of tricks (3, 5 or 7). Only you see your hand.</p>,
      },
      {
        id: 'turn',
        title: 'A trick',
        body: (
          <ol>
            <li>Everyone picks one card from their hand at the same time. Nobody sees a pick until the reveal.</li>
            <li>When the last player has picked, all the cards are shown together.</li>
            <li>After a short look, the highest card scores 1 point and the next trick begins.</li>
          </ol>
        ),
      },
      {
        id: 'scoring',
        title: 'Scoring and the end',
        body: <p>The game ends after the last trick. Most points wins; equal points share the win.</p>,
      },
      {
        id: 'example',
        title: 'Example',
        body: <p>Three players play 12, 47 and 30. 47 is highest, so its player scores 1 point. All three cards are discarded.</p>,
      },
      {
        id: 'controls',
        title: 'On screen',
        body: (
          <ul>
            <li>Tap a card in your hand at the bottom to play it. A played card cannot be taken back.</li>
            <li>When someone has picked, a face-down card shows at their place. Numbers appear once everyone has picked.</li>
            <li>The seat list shows who the game is waiting for and how much time is left.</li>
          </ul>
        ),
      },
    ],
  },
};
