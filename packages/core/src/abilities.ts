import {tr} from './messages.ts';
import type {AppLocale} from './locale.ts';

/** What Anthill can do, in the words of the help. The screen lists it, and whoever answers a question about Anthill goes by it. */
export type AbilityStep='add'|'compose'|'run'|'comment'|'history';
export interface Ability{title:string;says:string;where:string;saysLabels?:readonly string[];whereLabels?:readonly string[];/** Where the practice board shows it. */step?:AbilityStep;/** Someone invited can do this too. */editor?:true}

export const abilities:Ability[]=[
  {title:'말로 보드 고치기',says:'서브마린을 누르고 말하면서 마우스로 가리킵니다. 고친 모습을 먼저 보여 주고, “저장해”라고 하면 저장합니다. Space로 멈춥니다.',where:'위쪽 막대 · 서브마린'},
  {title:'생각 그리기',says:'떠오른 것을 노드로 적고 선으로 잇습니다. 여러 노드를 그룹으로 묶고, 정리를 누르면 가지런해집니다.',where:'보드 · Tab, Enter, ⌘G, ⌘L',step:'add',editor:true},
  {title:'긴 글을 구조로 펼치기',says:'기획서나 긴 프롬프트를 붙여넣으면 묶음과 노드로 나눠 보드에 놓습니다.',where:'새 보드 또는 보드에 붙여넣기'},
  {title:'하고 싶은 일을 단계로 바꾸기',says:'원하는 결과를 한 줄로 적으면 AI가 단계와 담당을 제안합니다. 읽어 보고 보드에 넣습니다.',where:'{0} 탭 · {1}',whereLabels:['실행','구성하기'],step:'compose'},
  {title:'실행하고 승인하기',says:'단계마다 Codex, Claude, Grok이나 사람이 일합니다. 사람이 확인하는 단계에서는 승인해야 다음으로 갑니다.',where:'{0} 탭 · {1}',whereLabels:['실행','실행'],step:'run'},
  {title:'정한 때에 자동으로 실행하기',says:'시각, 새 파일, 다른 보드의 완료로 보드를 시작합니다. 예약 시각에 맡은 Mac이 꺼져 있으면 ‘{0}’로 기다렸다가 켜진 뒤 한 번만 실행합니다.',saysLabels:['시작 대기'],where:'왼쪽 목록 · {0}',whereLabels:['자동화']},
  {title:'휴대폰과 Mac으로 알림 받기',says:'왼쪽 목록에서 {0} → {1}을 열고 ‘{2}’를 켭니다. 승인을 기다리거나 문제가 생기면 알림을 받습니다. 완료 알림은 자동화마다 켭니다.',saysLabels:['자동화','알림','이 기기에서 알림 받기'],where:'왼쪽 목록 · {0} · {1}',whereLabels:['자동화','알림']},
  {title:'여러 가지 결과물 만들기',says:'글, 표, 후보, 발표 자료, 웹 화면, 파일, 이미지, 카드, 영상 가운데 고릅니다. 엑셀, PPT, 워드로도 저장합니다.',where:'{0} 탭 · {1}',whereLabels:['속성','결과물']},
  {title:'파일 넣고 읽히기',says:'사진, 문서, 표, 코드를 끌어 놓거나 붙여넣습니다. 선으로 이은 단계가 그 내용을 읽습니다.',where:'보드에 끌어 놓기 · 실행 탭의 클립'},
  {title:'만든 보드 다시 쓰기',says:'잘 짜 둔 보드를 다른 보드에 링크합니다. 원본을 고치면 링크한 곳에도 반영됩니다.',where:'왼쪽 목록에서 끌어 놓기 · 바탕 우클릭의 보드 링크'},
  {title:'보드 여러 개를 프로젝트로 묶기',says:'보드를 골라 한 프로젝트에 모읍니다. 보드의 내용은 합치지 않고 그대로 둡니다.',where:'왼쪽 목록 · {0}',whereLabels:['선택']},
  {title:'모양 바꾸기',says:'테마와 배경, 노드 도형과 색, 선 모양을 고릅니다.',where:'{0} 탭',whereLabels:['모양'],editor:true},
  {title:'의견 남기고 AI 부르기',says:'노드나 선에 주석을 답니다. @로 Codex, Claude, Grok을 부르고, 보드 소유자가 ‘답변 요청’을 누르면 답합니다. 답마다 어느 모델인지 적힙니다.',where:'{0} 탭, {1} 탭',whereLabels:['주석','채팅'],step:'comment',editor:true},
  {title:'만든 사람과 이력 보기',says:'누가 언제 만들고 고쳤는지, 앞뒤로 어떤 노드와 이어지는지 봅니다.',where:'노드 선택 · {0} 탭',whereLabels:['속성'],step:'history',editor:true},
  {title:'대화에서 보드 고치기',says:'Codex, Claude Code, Grok 대화에서 말로 보드를 만들고 고칩니다. 먼저 연결 점검에서 등록하세요.',where:'함께 보기'},
  {title:'대화에서 그린 그림 모아 보기',says:'설명하려고 그린 그림이 대화마다 한 권으로 모입니다. 장을 넘겨 보고, 남길 그림에는 ‘{0}’을 누릅니다. 30일 동안 쓰지 않으면 접어 둡니다.',saysLabels:['보관'],where:'왼쪽 목록 · {0}',whereLabels:['대화 그림']},
  {title:'대화와 함께 보기',says:'‘{0}’에서 문장을 복사해 열어 둔 대화에 보냅니다. 연결이나 단계를 바꾸면 대화가 먼저 말을 꺼냅니다. 코드는 허락을 받고 고칩니다.',saysLabels:['함께 보기'],where:'위쪽 막대 · {0}',whereLabels:['함께 보기']},
  {title:'Mac 폴더 연결하고 명령 허락하기',says:'프로젝트 폴더를 이으면 그 폴더의 운영 규칙과 작업 기록을 봅니다. 컴퓨터 명령을 실행하는 단계도 여기서 허락합니다. 이 Anthill의 주인만 할 수 있습니다.',where:'왼쪽 목록 · {0}',whereLabels:['Mac 폴더 연결']},
  {title:'선에 이름 적기',says:'선을 두 번 클릭하거나 선택한 뒤 F2를 눌러 이름과 의미를 적습니다. Enter로 저장하고 Esc로 취소합니다.',where:'보드 · 선 두 번 클릭 또는 F2',editor:true},
  {title:'승인 결과로 경로 나누기',says:'승인 노드에서 나가는 선을 고릅니다. {0} 탭의 {1}에서 ‘{2}’ 또는 ‘{3}’을 고릅니다.',saysLabels:['속성','조건','승인하면','거절하면'],where:'선 선택 · {0} 탭',whereLabels:['속성'],editor:true},
  {title:'실행을 다른 Mac에 맡기기',says:'{0} → {1} → {2}에서 ‘{3}’를 누릅니다. 보드의 {4} 탭에서 ‘{5}’을 고릅니다. 이 Anthill의 주인만 Mac을 추가하거나 배정할 수 있습니다. 실행 중인 보드는 옮길 수 없습니다.',saysLabels:['설정','연결','실행할 Mac','Mac 추가','실행','실행할 곳'],where:'{0} 탭 · {1}',whereLabels:['실행','실행할 곳']},
  {title:'폴더 자동화가 실행되는 Mac 바꾸기',says:'폴더에서 시작하는 자동화는 보드를 맡은 Mac의 폴더를 봅니다. 보드를 다른 Mac으로 옮기면 자동화가 꺼집니다. 옮긴 Mac에서 폴더를 다시 고른 뒤 켜세요.',where:'왼쪽 목록 · {0}',whereLabels:['자동화']},
  {title:'다른 Mac의 백업에서 보드 되살리기',says:'연결한 Mac은 매일 서버의 보드와 파일을 백업합니다. 보드는 최근 14일치를 남깁니다. {0}는 원래 자료를 보존하고 새 폴더에 되살립니다. 복원 직후 자동화는 기본으로 꺼져 있습니다.',saysLabels:['bin/aflow-restore'],where:'백업 · {0}',whereLabels:['bin/aflow-restore']},
  {title:'로그인하고 내 보드 열기',says:'Google 계정이나 이 기기에서 확인한 계정으로 들어갑니다. {0}에서 내 계정을 확인하고 로그아웃합니다.',saysLabels:['계정'],where:'{0} → {1}',whereLabels:['설정','계정']},
  {title:'앱 언어',says:'처음 로그인하면 브라우저 언어로 새 보드가 열립니다. {0} → {1}에서 앱 언어와 음성 입력 언어를 고릅니다.',saysLabels:['설정','화면과 언어'],where:'{0} → {1}',whereLabels:['설정','화면과 언어'],editor:true},
];
export function abilityWords(ability:Ability,locale:AppLocale){
  const label=(source:string)=>tr(locale,source);
  return {
    title:label(ability.title),
    says:tr(locale,ability.says,...(ability.saysLabels??[]).map(label)),
    where:tr(locale,ability.where,...(ability.whereLabels??[]).map(label)),
  };
}

export const shortcuts:[string,[string,string][]][]=[
  ['그리기',[['이어지는 노드','Tab'],['옆 노드','Enter'],['이름 고치기','F2'],['선에 이름 적기','선 두 번 클릭'],['이름 확정','⇧ Enter'],['원하는 자리에 노드','빈 곳 두 번 클릭'],['지우기','⌫']]],
  ['고르기와 이동',[['가까운 노드로','방향키'],['모두 고르기','⌘ A'],['여러 개 고르기','빈 곳에서 끌기'],['고른 노드 조금씩 옮기기','⇧ 방향키'],['화면 옮기기','Space 누른 채 끌기'],['고르기 취소','Esc']]],
  ['정리',[['가지런히 놓기','⌘ L'],['맞춤 없이 끌기','⌥ + 끌기'],['그룹으로 묶기','⌘ G'],['그룹 풀기','⇧ ⌘ G'],['되돌리기','⌘ Z'],['다시 하기','⇧ ⌘ Z']]],
  ['찾기와 쓰기',[['보드 찾기','⌘ K'],['이 보드에서 노드 찾기','⌘ F'],['내용 적기','⌘ Enter'],['주석 등록','⌘ Enter'],['채팅 보내기','Enter']]],
];

/** One question about Anthill that was answered before, so the next one can lean on it. */
export interface HelpTurn{question:string;answer:string}
export interface HelpAnswer{answer:string;/** Whether Anthill can do what was asked for. */can:'yes'|'partly'|'no';/** Titles of the abilities that lead there. */related:string[];/** Who answered. */agent:string;model?:string|null}
