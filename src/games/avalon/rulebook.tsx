import type { Rulebook } from '../../ui/gameClient.ts';
import { RuleShot } from '../../ui/RuleShot.tsx';
import { shots } from './shots/index.ts';
import { EVIL_COUNT, TEAM_SIZES } from './engine.ts';

const COUNTS = [5, 6, 7, 8, 9, 10];

/** Players, sides and quest sizes, straight from the engine's tables so the rulebook cannot drift from the game. */
function SizeTable({ head }: { head: [string, string, string, string] }) {
  return (
    <table>
      <thead>
        <tr>
          {head.map((h) => (
            <th key={h} scope="col">
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {COUNTS.map((n) => (
          <tr key={n}>
            <td>{n}</td>
            <td>{n - EVIL_COUNT[n]}</td>
            <td>{EVIL_COUNT[n]}</td>
            <td>{TEAM_SIZES[n].map((s, q) => (q === 3 && n >= 7 ? `${s}*` : String(s))).join(' · ')}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export const rulebook: Rulebook = {
  ko: {
    summary: '선과 악이 숨은 채 원정대를 꾸려요. 선은 원정 세 번을 성공시키고 멀린을 지켜야 하고, 악은 원정 세 번을 망치거나 마지막에 멀린을 찾아내면 이겨요.',
    sections: [
      {
        id: 'setup',
        title: '준비',
        body: (
          <>
            <p>5명에서 10명이 함께해요. 모두 몰래 역할을 하나씩 받아요. 인원에 따라 선과 악의 수, 원정마다 갈 사람 수가 정해져 있어요.</p>
            <SizeTable head={['인원', '선', '악', '원정대 크기 (1~5번째)']} />
            <p>* 7명 이상이면 4번째 원정은 실패 카드가 2장 나와야 실패해요.</p>
            <p>선에는 항상 멀린이, 악에는 항상 암살자가 있어요. 방장은 대기실에서 퍼시벌, 모르가나, 모드레드, 오베론을 더할 수 있어요. 나머지 자리는 충성스러운 신하(선)와 악의 하수인(악)이에요. 악 자리보다 특수 역할이 많으면 오베론, 모드레드 순으로 빠져요.</p>
            <p>게임이 시작되면 처음 대표를 무작위로 정해요.</p>
          </>
        ),
      },
      {
        id: 'roles',
        title: '역할과 처음에 아는 것',
        body: (
          <ul>
            <li><b>멀린(선)</b>: 악을 모두 알아요. 단 모드레드는 보이지 않아요. 오베론은 보여요.</li>
            <li><b>퍼시벌(선)</b>: 멀린과 모르가나 두 사람을 알지만, 누가 누구인지는 몰라요. 모르가나가 없으면 멀린만 보여요.</li>
            <li><b>충성스러운 신하(선)</b>: 아무것도 몰라요.</li>
            <li><b>암살자, 모르가나, 모드레드, 악의 하수인(악)</b>: 서로 악이라는 것을 알아요(오베론은 빼고). 누가 어떤 역할인지까지는 몰라요.</li>
            <li><b>오베론(악)</b>: 다른 악을 모르고, 다른 악도 오베론을 몰라요.</li>
          </ul>
        ),
      },
      {
        id: 'turn',
        title: '한 라운드의 진행',
        body: (
          <ol>
            <li>
              <b>역할 확인</b>: 게임 시작 때 모두 자기 역할을 읽고 준비를 눌러요.
              <RuleShot shots={shots} name="night-ko" alt="게임 시작 때 다나의 화면. 내 역할 카드에 멀린이라고 쓰여 있고, 탁자의 자리 중 두 사람에 악 표시가 붙어 있어요. 아래에 준비 버튼이 있어요.">
                다나는 멀린이라서 악 두 사람이 표시돼요. 다른 사람은 이 화면을 볼 수 없어요.
              </RuleShot>
            </li>
            <li>
              <b>제안</b>: 대표가 이번 원정에 갈 사람을 정해진 수만큼 골라요. 자기 자신을 넣어도 돼요.
              <RuleShot shots={shots} name="propose-ko" alt="대표 민아의 화면. 탁자에서 민아와 준이 골라져 있고, 원정대 제안 버튼에 2/2라고 쓰여 있어요.">
                예시의 첫 제안: 대표 민아가 자신과 준을 골랐어요.
              </RuleShot>
            </li>
            <li>
              <b>투표</b>: 모두(대표도) 찬성이나 반대를 몰래 고르고, 마지막 표가 들어오면 누가 어떻게 투표했는지 한꺼번에 공개돼요. 절반보다 많이 찬성하면 승인, 같거나 적으면 거절이에요.
              <RuleShot shots={shots} name="vote-ko" alt="투표 중인 화면. 원정대 민아와 준이 표시되고, 세 사람은 투표했고, 테오와 다나는 아직 투표 중이에요. 아래에 찬성과 반대 버튼이 있어요.">
                모두 몰래 찬성이나 반대를 골라요. 누가 투표했는지만 보여요.
              </RuleShot>
              <RuleShot shots={shots} name="vote-reveal-ko" alt="투표 공개 화면. 자리마다 찬성 또는 반대가 보이고, 찬성 3 반대 2로 승인되었어요.">
                마지막 표가 들어오면 모두의 표가 공개돼요. 찬성 3은 5의 절반보다 많으니 승인이에요.
              </RuleShot>
            </li>
            <li><b>거절되면</b>: 대표가 왼쪽(다음 자리) 사람에게 넘어가고 다시 제안해요. 한 원정에서 다섯 번 연속 거절되면 그 자리에서 악이 이겨요.</li>
            <li>
              <b>승인되면 원정</b>: 원정대만 몰래 성공이나 실패 카드를 내요. 선은 반드시 성공을 내야 하고, 악은 둘 중 아무거나 낼 수 있어요. 카드는 섞여서 공개되니 누가 실패를 냈는지는 알 수 없어요. 실패가 한 장이라도 있으면 원정 실패예요(7명 이상의 4번째 원정은 2장).
              <RuleShot shots={shots} name="quest-ko" alt="원정 중인 준의 화면. 준은 악이라서 성공과 실패 버튼이 모두 있어요. 민아는 이미 카드를 냈어요.">
                원정대인 준은 악이라 성공이나 실패를 고를 수 있어요. 선은 성공만 낼 수 있어요.
              </RuleShot>
              <RuleShot shots={shots} name="quest-reveal-ko" alt="원정 결과 화면. 섞인 카드 두 장 중 하나가 실패라서 첫 원정이 실패로 표시돼요.">
                섞여서 공개된 카드에 실패가 한 장 있어서 원정 실패예요. 누가 냈는지는 알 수 없어요.
              </RuleShot>
            </li>
            <li>원정이 끝나면 대표가 다음 사람에게 넘어가고, 거절 횟수는 다시 0부터 세요.</li>
          </ol>
        ),
      },
      {
        id: 'scoring',
        title: '승리',
        body: (
          <ul>
            <li>원정이 세 번 실패하면 악이 이겨요.</li>
            <li>한 원정에서 제안이 다섯 번 연속 거절되면 악이 이겨요.</li>
            <li>
              원정이 세 번 성공하면 마지막 기회가 와요. 악은 모두 정체를 드러내고 의논한 뒤, 암살자가 선 플레이어 한 명을 멀린으로 지목해요. 맞히면 악이, 틀리면 선이 이겨요.
              <RuleShot shots={shots} name="assassin-ko" alt="암살 단계에서 암살자의 화면. 악 두 사람이 드러나 있고, 선 플레이어의 자리를 눌러 멀린을 지목해요. 아래 버튼은 고르기 전까지 꺼져 있어요.">
                원정 세 번이 성공하면 악이 드러나고, 암살자가 멀린이라고 생각하는 사람을 골라요.
              </RuleShot>
            </li>
            <li>결과 화면에서는 이긴 편 모두가 1등이고, 모든 사람의 역할이 공개돼요.</li>
          </ul>
        ),
      },
      {
        id: 'example',
        title: '예시',
        body: (
          <>
            <p>5명(선 3, 악 2) 게임의 첫 원정은 2명이 가요. 대표 민아가 자신과 준을 골랐어요. 투표는 찬성 3, 반대 2. 3은 5의 절반(2.5)보다 많으니 승인이에요.</p>
            <p>민아와 준이 카드를 내고, 섞인 카드 두 장이 공개돼요: 성공 1장, 실패 1장. 실패가 1장 있으니 원정 실패예요. 둘 중 한 명은 분명 악이지만, 누구인지는 카드로 알 수 없어요. 이제 대표는 민아 다음 자리의 소라에게 넘어가고, 두 번째 원정(3명)의 제안이 시작돼요.</p>
            <p>만약 투표가 찬성 2, 반대 3이었다면 거절이고, 소라가 같은 첫 원정의 두 번째 제안을 해요.</p>
          </>
        ),
      },
      {
        id: 'variants',
        title: '이 게임에서 정한 것',
        body: (
          <ul>
            <li>기본 역할은 멀린과 암살자예요. 퍼시벌과 모르가나는 처음부터 켜져 있고, 모드레드, 오베론, 호수의 여인은 방장이 켤 수 있어요.</li>
            <li><b>호수의 여인</b>(선택): 처음 대표의 오른쪽 사람이 가지고 시작해요. 2, 3, 4번째 원정이 끝날 때마다 가진 사람이 다른 한 명을 골라 그 사람이 선인지 악인지 몰래 확인하고, 호수의 여인을 그 사람에게 넘겨요. 이미 가졌던 사람은 고를 수 없어요. 누가 누구를 확인했는지는 모두 보지만 결과는 확인한 사람만 봐요.</li>
            <li>암살 단계에서 악은 화면에 정체가 공개되고(오베론 포함), 암살자는 선 플레이어 중에서만 고를 수 있어요. 원래 게임에서 악이 정체를 밝히고 의논하는 것과 같아요.</li>
            <li>게임 시작 때 모두가 역할을 확인하고 준비를 눌러야 첫 제안이 시작돼요. 눈을 감고 확인하는 밤 단계를 화면으로 옮긴 거예요.</li>
            <li>대화는 게임 밖 음성 채팅으로 해요. 화면은 지금 단계와 지난 제안, 투표 기록을 보여줘요.</li>
          </ul>
        ),
      },
      {
        id: 'controls',
        title: '화면 사용법',
        body: (
          <ul>
            <li>맨 위 줄은 다섯 원정이에요. 숫자는 원정대 인원, 결과가 나면 성공이나 실패와 실패 카드 수가 보여요. 그 아래 점 다섯 개는 이번 원정의 제안 횟수예요. 다섯 번째 점은 마지막 기회예요.</li>
            <li>원탁 위쪽 문장이 지금 할 일이에요. 내 차례이면 강조되고, 아래 단추가 나타나요.</li>
            <li>대표일 때: 원탁의 플레이어를 눌러 원정대에 넣거나 빼고, <b>원정대 제안</b>을 눌러요.</li>
            <li>투표: <b>찬성</b> 또는 <b>반대</b>. 표가 다 모이면 각 자리 아래에 누가 어떻게 투표했는지 잠깐 보이고, 기록에 남아요.</li>
            <li>원정: 원정대에 뽑히면 <b>성공</b> 또는 <b>실패</b>를 눌러요. 선은 실패 단추가 잠겨 있어요.</li>
            <li>호수의 여인과 암살: 원탁에서 한 명을 누른 뒤 아래 단추로 확정해요.</li>
            <li>아래의 <b>내 역할</b> 칸에 내 역할과 처음에 아는 사람이 있어요. 원탁의 자리에도 <b>악</b>, <b>멀린?</b> 같은 표시로 보여요. <b>가리기</b>로 잠시 숨길 수 있어요.</li>
            <li><b>제안과 투표 기록</b>에는 원정마다 모든 제안, 대표, 원정대, 찬성과 반대한 사람이 최신순으로 쌓여요.</li>
            <li>왼쪽 자리 목록에서 누구를 기다리는지, 남은 시간이 보여요. 시간이 다 되거나 자리를 비우면 컴퓨터가 대신 골라요(선이라면 항상 성공을 내요).</li>
          </ul>
        ),
      },
    ],
  },
  en: {
    summary: 'Hidden good and evil players send teams on quests. Good wins by succeeding three quests and keeping Merlin hidden; evil wins by failing three quests or finding Merlin at the end.',
    sections: [
      {
        id: 'setup',
        title: 'Setup',
        body: (
          <>
            <p>5 to 10 players. Everyone secretly gets one role. The table size sets how many are good and evil, and how many go on each quest.</p>
            <SizeTable head={['Players', 'Good', 'Evil', 'Team sizes (quests 1 to 5)']} />
            <p>* With 7 or more players, the fourth quest fails only if two fail cards are played.</p>
            <p>Good always has Merlin and evil always has the Assassin. In the lobby the host can add Percival, Morgana, Mordred and Oberon. The other seats are loyal servants (good) and minions (evil). If there are more special evil roles than evil seats, Oberon drops out first, then Mordred.</p>
            <p>The first leader is picked at random.</p>
          </>
        ),
      },
      {
        id: 'roles',
        title: 'Roles and what they know',
        body: (
          <ul>
            <li><b>Merlin (good)</b>: knows every evil player except Mordred. Oberon is visible to Merlin.</li>
            <li><b>Percival (good)</b>: sees two players, Merlin and Morgana, but not which is which. Without Morgana, sees only Merlin.</li>
            <li><b>Loyal servant (good)</b>: knows nothing.</li>
            <li><b>Assassin, Morgana, Mordred, minions (evil)</b>: know each other as evil (all but Oberon), though not each other's exact roles.</li>
            <li><b>Oberon (evil)</b>: does not know the other evil players, and they do not know Oberon.</li>
          </ul>
        ),
      },
      {
        id: 'turn',
        title: 'A round',
        body: (
          <ol>
            <li>
              <b>Roles</b>: at the start everyone reads their role and presses Ready.
              <RuleShot shots={shots} name="night-en" alt="Dana’s screen at the start: her role card says Merlin, and two players at the table are tagged Evil. Below, the Ready button.">
                Dana is Merlin, so she sees the two evil players marked. Nobody else sees this screen.
              </RuleShot>
            </li>
            <li>
              <b>Proposal</b>: the leader picks the number of players this quest needs. They may include themselves.
              <RuleShot shots={shots} name="propose-en" alt="Mina’s screen as the leader: Mina and Jun are selected at the table, and the Send team button reads 2/2.">
                The example’s first proposal: Mina, the leader, picked herself and Jun.
              </RuleShot>
            </li>
            <li>
              <b>Vote</b>: everyone, the leader too, picks Approve or Reject in secret. When the last vote is in, all votes are shown with names. More than half approving passes the team; a tie or fewer rejects it.
              <RuleShot shots={shots} name="vote-en" alt="The vote: the team, Mina and Jun, is marked; three players have voted, Theo and Dana are still voting. Below, the Approve and Reject buttons.">
                Everyone picks Approve or Reject in secret. Only who has voted shows.
              </RuleShot>
              <RuleShot shots={shots} name="vote-reveal-en" alt="The votes shown: each seat reads Approve or Reject, 3 to 2, and the team is approved.">
                When the last vote is in, every vote is shown. 3 of 5 is more than half: approved.
              </RuleShot>
            </li>
            <li><b>Rejected</b>: the lead passes to the next seat, who proposes again. A fifth rejection in a row on the same quest wins the game for evil on the spot.</li>
            <li>
              <b>Approved, the quest</b>: only the team plays a card in secret, Success or Fail. Good must play Success; evil may play either. The cards are shuffled before they are shown, so nobody can tell who played a Fail. One Fail fails the quest (two on the fourth quest at 7 or more players).
              <RuleShot shots={shots} name="quest-en" alt="Jun’s screen on the quest: Jun is evil, so he has both the Success and Fail buttons. Mina has already played.">
                Jun is on the team and evil, so he may play Success or Fail. Good can only play Success.
              </RuleShot>
              <RuleShot shots={shots} name="quest-reveal-en" alt="The quest result: of the two shuffled cards one is a Fail, so the first quest is marked failed.">
                The cards come out shuffled with one Fail: the quest fails, and nobody can tell whose card it was.
              </RuleShot>
            </li>
            <li>After the quest the lead passes on and the rejection count starts over.</li>
          </ol>
        ),
      },
      {
        id: 'scoring',
        title: 'Winning',
        body: (
          <ul>
            <li>Three failed quests: evil wins.</li>
            <li>Five rejected proposals in a row on one quest: evil wins.</li>
            <li>
              Three successful quests: evil gets one last chance. Evil reveals itself and talks it over, then the Assassin names one good player as Merlin. A hit wins for evil, a miss for good.
              <RuleShot shots={shots} name="assassin-en" alt="The Assassin’s screen at the assassination: the two evil players are revealed; the good players’ seats can be tapped to name Merlin, and the button below stays off until one is picked.">
                After three successful quests evil is revealed, and the Assassin names who they think is Merlin.
              </RuleShot>
            </li>
            <li>On the results screen every player on the winning side shares first place, and every role is shown.</li>
          </ul>
        ),
      },
      {
        id: 'example',
        title: 'Example',
        body: (
          <>
            <p>In a 5-player game (3 good, 2 evil) the first quest takes 2 players. The leader, Mina, proposes Mina and Jun. The vote is 3 approve, 2 reject. 3 is more than half of 5 (2.5), so the team goes.</p>
            <p>Mina and Jun play their cards and the two shuffled cards are shown: one Success, one Fail. One Fail is enough, so the quest fails. One of the two must be evil, but the cards cannot say which. The lead passes to Sora, the next seat, who proposes a team of 3 for quest 2.</p>
            <p>Had the vote been 2 approve, 3 reject, the team would be rejected and Sora would make the second proposal for the same first quest.</p>
          </>
        ),
      },
      {
        id: 'variants',
        title: 'Choices made here',
        body: (
          <ul>
            <li>Merlin and the Assassin are always in. Percival and Morgana start switched on; Mordred, Oberon and the Lady of the Lake are host options.</li>
            <li><b>Lady of the Lake</b> (optional): starts with the player on the first leader's right. After quests 2, 3 and 4 its holder picks another player, secretly learns whether they are good or evil, and hands the Lady to them. Nobody who has held it can be picked. Everyone sees who looked at whom; only the holder sees the answer.</li>
            <li>At the assassination the screen reveals the evil players (Oberon too) and the Assassin can only pick a good player. This matches the table game, where evil reveals itself to discuss.</li>
            <li>The game waits for everyone to read their role and press Ready before the first proposal: the eyes-closed night phase, on screen.</li>
            <li>Talking happens over voice chat outside the game. The screen shows the current step and the full record of proposals and votes.</li>
          </ul>
        ),
      },
      {
        id: 'controls',
        title: 'On screen',
        body: (
          <ul>
            <li>The top row is the five quests: the number is the team size; once played it shows Succeeded or Failed and the fail cards. The five dots below count this quest's proposals; the fifth is the last chance.</li>
            <li>The sentence at the top of the table says what happens now. When it is your decision it is highlighted and the buttons appear under the table.</li>
            <li>As leader: tap players on the table to add or remove them, then press <b>Send team</b>.</li>
            <li>Vote: <b>Approve</b> or <b>Reject</b>. When all votes are in, each seat shows its vote for a moment and the vote goes into the record.</li>
            <li>Quest: if you are on the team, press <b>Success</b> or <b>Fail</b>. For good players the Fail button is locked.</li>
            <li>Lady of the Lake and the assassination: tap a player on the table, then confirm with the button below.</li>
            <li><b>Your role</b> shows your role and who you know. The seats on the table carry the same marks (<b>Evil</b>, <b>Merlin?</b>). <b>Hide</b> covers it for a moment.</li>
            <li><b>Proposals and votes</b> lists every proposal of every quest, newest first: leader, team, and who approved and rejected.</li>
            <li>The seat list on the left shows who the game is waiting for and the time left. When time runs out or a player is away, the computer decides for them (as good it always plays Success).</li>
          </ul>
        ),
      },
    ],
  },
};
