export default {
  '모델 ID를 비워 둘 수 없습니다.': [
    'Enter a model ID.', 'モデルIDを入力してください。', '请输入模型 ID。', '請輸入模型 ID。', 'Introduce un ID de modelo.', 'Saisissez un identifiant de modèle.',
  ],
  '추론 강도를 비워 둘 수 없습니다.': [
    'Choose a reasoning effort level.', '推論の強度を選んでください。', '请选择推理强度。', '請選擇推理強度。', 'Elige un nivel de esfuerzo de razonamiento.', 'Choisissez un niveau d’effort de raisonnement.',
  ],
  '글이 아닌 결과를 만드는 단계는 열어 둔 대화에 맡길 수 없습니다. 모델을 고르거나 결과물을 글로 바꾸세요.': [
    'A step that produces a non-text result cannot use an open chat. Choose a model or switch the output to text.',
    'テキスト以外の結果を作るステップは、開いている会話に任せられません。モデルを選ぶか、出力をテキストに変更してください。',
    '生成非文本结果的步骤不能交给已打开的对话。请选择模型或改用文本输出。',
    '產生非文字結果的步驟無法交給已開啟的對話。請選擇模型，或將輸出改為文字。',
    'Un paso con un resultado que no sea texto no se puede asignar a una conversación abierta. Elige un modelo o cambia el resultado a texto.',
    'Une étape qui produit un résultat autre que du texte ne peut pas être confiée à une conversation ouverte. Choisissez un modèle ou passez à une sortie texte.',
  ],
  '항목마다 따로 하는 단계는 결과 형식을 직접 정하거나 열어 둔 대화에 맡길 수 없습니다. 둘 중 하나를 꺼 주세요.': [
    'Running a step for each item is incompatible with a custom output schema or an open chat. Turn off one of the conflicting options.',
    '項目ごとに実行するステップでは、出力スキーマを指定したり、開いている会話に任せたりできません。競合する設定の一方をオフにしてください。',
    '逐项执行的步骤不能自定义输出结构，也不能交给已打开的对话。请关闭一项冲突的设置。',
    '逐項執行的步驟無法自訂輸出結構，也無法交給已開啟的對話。請關閉其中一項衝突的設定。',
    'La ejecución por elemento es incompatible con un esquema de salida personalizado o una conversación abierta. Desactiva una de las opciones en conflicto.',
    'L’exécution par élément est incompatible avec un schéma de sortie personnalisé ou une conversation ouverte. Désactivez l’une des options en conflit.',
  ],
  '스킬 이름을 비워 둘 수 없습니다.': [
    'Enter a skill name.', 'スキル名を入力してください。', '请输入技能名称。', '請輸入技能名稱。', 'Introduce un nombre para la habilidad.', 'Saisissez le nom de la compétence.',
  ],
  '선의 양 끝 노드가 없습니다.': [
    'The connection is missing an endpoint node.', '接続線の端点にノードがありません。', '连线缺少端点节点。', '連線缺少端點節點。', 'Falta un nodo en un extremo de la conexión.', 'Il manque un nœud à une extrémité de la connexion.',
  ],
  '그룹을 자기 자신이나 하위 그룹에 넣을 수 없습니다.': [
    'A group cannot contain itself or be placed in one of its subgroups.', 'グループを自分自身や配下のグループに入れることはできません。', '不能将组放入自身或其子组。', '無法將群組放入自身或其子群組。', 'Un grupo no puede contenerse a sí mismo ni colocarse dentro de uno de sus subgrupos.', 'Un groupe ne peut être placé ni dans lui-même ni dans l’un de ses sous-groupes.',
  ],
  '배치 트리의 부모 노드가 없습니다.': [
    'The parent node is missing from the layout tree.', '配置ツリーに親ノードがありません。', '布局树缺少父节点。', '版面配置樹缺少父節點。', 'Falta el nodo padre en el árbol de disposición.', 'Le nœud parent est absent de l’arborescence de disposition.',
  ],
  '소속 그룹이 없거나 그룹 노드가 아닙니다.': [
    'The assigned group is missing or is not a group node.', '所属先が存在しないか、グループノードではありません。', '所属组不存在，或对应节点不是组节点。', '所屬群組不存在，或對應的節點並非群組節點。', 'El grupo asignado no existe o no es un nodo de grupo.', 'Le groupe associé est introuvable ou ne correspond pas à un nœud de groupe.',
  ],
  '게이트의 종류는 or 또는 and여야 합니다.': [
    'The gate type must be "or" or "and".', 'ゲートの種類は or または and にしてください。', '门控类型必须为 or 或 and。', '閘門類型必須是 or 或 and。', 'El tipo de compuerta debe ser or o and.', 'Le type de porte doit être or ou and.',
  ],
  '입력 또는 출력에 같은 ID를 가진 포트가 있습니다.': [
    'Two input or two output ports share an ID.', '入力ポートまたは出力ポートに、同じIDが重複しています。', '输入端口或输出端口中存在重复的 ID。', '輸入或輸出連接埠有重複的 ID。', 'Hay dos puertos de entrada o dos de salida con el mismo ID.', 'Deux ports d’entrée ou deux ports de sortie ont le même identifiant.',
  ],
  '필수 입력 포트 "{0}"에 들어오는 선이 없습니다.': [
    'Required input port "{0}" has no incoming connection.', '必須の入力ポート「{0}」に入る接続線がありません。', '必填输入端口“{0}”没有接入连线。', '必填輸入連接埠「{0}」沒有接入連線。', 'El puerto de entrada obligatorio «{0}» no tiene ninguna conexión entrante.', 'Le port d’entrée obligatoire « {0} » n’a aucune connexion entrante.',
  ],
  '분기·승인 노드가 아닌 곳의 출력 포트 조건은 실행에서 무시됩니다.': [
    'Run ignores output port conditions on nodes other than decision and approval nodes.', '実行時は、分岐ノードと承認ノード以外の出力ポート条件は無視されます。', '运行时会忽略分支和批准节点以外的输出端口条件。', '執行時會忽略分支與核准節點以外的輸出連接埠條件。', 'Durante la ejecución se ignoran las condiciones de los puertos de salida salvo en los nodos de decisión y aprobación.', 'L’exécution ignore les conditions des ports de sortie, sauf sur les nœuds de décision et d’approbation.',
  ],
  '그룹 포트 "{0}"의 안쪽과 바깥쪽에 모두 선을 연결해야 합니다.': [
    'Connect both the inside and the outside of group port "{0}".', 'グループポート「{0}」の内側と外側の両方に接続線をつないでください。', '请在组端口“{0}”的内侧和外侧都接上连线。', '請在群組連接埠「{0}」內外兩側都接上連線。', 'Conecta ambos lados, interior y exterior, del puerto de grupo «{0}».', 'Reliez le port de groupe « {0} » de l’intérieur et de l’extérieur.',
  ],
  '시작 노드가 정확히 1개여야 합니다(현재 {0}개).': [
    'Exactly one start node is required (found {0}).', '開始ノードは1つだけ必要です（現在{0}個）。', '必须有且仅有一个开始节点（当前有 {0} 个）。', '必須有且只有一個開始節點（目前有 {0} 個）。', 'Se necesita exactamente un nodo de inicio (hay {0}).', 'Il faut exactement un nœud de départ (nombre actuel : {0}).',
  ],
  '끝 노드가 1개 이상 필요합니다.': [
    'At least one end node is required.', '終了ノードが1つ以上必要です。', '至少需要一个结束节点。', '至少需要一個結束節點。', 'Se necesita al menos un nodo de fin.', 'Il faut au moins un nœud de fin.',
  ],
  '{0}의 종류를 정해야 합니다.': [
    'Choose a node type for {0}.', '{0}のノードの種類を選んでください。', '请为 {0} 选择节点类型。', '請為 {0} 選擇節點類型。', 'Elige un tipo de nodo para {0}.', 'Choisissez un type de nœud pour {0}.',
  ],
  '설명 노드 {0}에 연결된 선은 실행에서 무시됩니다.': [
    'Run ignores connections to note node {0}.', 'メモノード {0} につながる接続線は実行時に無視されます。', '运行时会忽略接到说明节点 {0} 的连线。', '執行時會忽略接到說明節點 {0} 的連線。', 'Durante la ejecución se ignoran las conexiones al nodo de nota {0}.', 'L’exécution ignore les connexions reliées au nœud de note {0}.',
  ],
  '시작 노드로 들어오는 선이 있으면 안 됩니다.': [
    'The start node cannot have incoming connections.', '開始ノードに入る接続線は置けません。', '开始节点不能有接入连线。', '開始節點不能有接入連線。', 'El nodo de inicio no puede tener conexiones entrantes.', 'Le nœud de départ ne peut avoir aucune connexion entrante.',
  ],
  '끝 노드에서 나가는 선이 있으면 안 됩니다.': [
    'An end node cannot have outgoing connections.', '終了ノードから出る接続線は置けません。', '结束节点不能引出连线。', '結束節點不能有接出的連線。', 'Un nodo de fin no puede tener conexiones salientes.', 'Un nœud de fin ne peut avoir aucune connexion sortante.',
  ],
  '{0}로 들어오는 선이 없습니다.': [
    '{0} has no incoming connection.', '{0}に入る接続線がありません。', '{0} 没有接入连线。', '{0} 沒有接入連線。', '{0} no tiene ninguna conexión entrante.', '{0} n’a aucune connexion entrante.',
  ],
  '{0}에서 나가는 선이 없습니다.': [
    '{0} has no outgoing connection.', '{0}から出る接続線がありません。', '{0} 没有引出连线。', '{0} 沒有接出的連線。', '{0} no tiene ninguna conexión saliente.', '{0} n’a aucune connexion sortante.',
  ],
  '{0}로 선이 {1}개 들어옵니다. 합류 방식(any/all)을 정해야 합니다.': [
    '{0} has {1} incoming connections. Choose how they join (any/all).', '{0}に入る接続線が{1}本あります。合流の方法（any/all）を選んでください。', '{0} 有 {1} 条接入连线。请选择汇合方式（any/all）。', '{0} 有 {1} 條接入連線。請選擇匯合方式（any/all）。', '{0} tiene {1} conexiones entrantes. Elige cómo se unen (any/all).', '{0} a {1} connexions entrantes. Choisissez le mode de jonction (any/all).',
  ],
  '{0}에 적을 내용이 비어 있습니다.': [
    '{0} needs content.', '{0}に記入する内容がありません。', '请填写 {0} 的内容。', '請填寫 {0} 的內容。', 'Falta el contenido de {0}.', 'Renseignez le contenu de {0}.',
  ],
  '작업 {0}에 실행할 명령이 없습니다.': [
    'Task {0} has no command to run.', 'タスク {0} に実行するコマンドがありません。', '任务 {0} 没有要运行的命令。', '任務 {0} 沒有可執行的指令。', 'La tarea {0} no tiene ningún comando para ejecutar.', 'La tâche {0} n’a aucune commande à exécuter.',
  ],
  '에이전트 단계 {0}의 담당 에이전트를 정해야 합니다.': [
    'Choose an agent for step {0}.', 'ステップ {0} を担当するエージェントを選んでください。', '请为步骤 {0} 选择负责的智能体。', '請為步驟 {0} 選擇負責的代理程式。', 'Asigna un agente al paso {0}.', 'Attribuez un agent à l’étape {0}.',
  ],
  '{0}의 모델을 다시 골라 주세요. Antigravity는 이제 쓰지 않습니다.': [
    'Choose a new model for {0}. Antigravity is no longer supported.', '{0}のモデルを選び直してください。Antigravity は利用できなくなりました。', '请为 {0} 重新选择模型。Antigravity 已停止支持。', '請為 {0} 重新選擇模型。Antigravity 已停止支援。', 'Elige otro modelo para {0}. Antigravity ya no es compatible.', 'Choisissez un autre modèle pour {0}. Antigravity n’est plus pris en charge.',
  ],
  '조건은 분기·승인 노드에서 나가는 선에만 쓸 수 있습니다.': [
    'Conditions are allowed only on connections leaving decision or approval nodes.', '条件を設定できるのは、分岐ノードまたは承認ノードから出る接続線だけです。', '条件只能用于从分支或批准节点引出的连线。', '條件只能設在分支或核准節點接出的連線上。', 'Solo se pueden poner condiciones en las conexiones que salen de nodos de decisión o aprobación.', 'Seules les connexions qui partent d’un nœud de décision ou d’approbation peuvent avoir une condition.',
  ],
  '분기 {0}의 결과값 목록이 비어 있습니다.': [
    'Decision {0} has no outcome values.', '分岐 {0} に結果の値が設定されていません。', '分支 {0} 的结果值列表为空。', '分支 {0} 尚未設定結果值。', 'La decisión {0} no tiene valores de resultado.', 'La décision {0} ne contient aucune valeur de résultat.',
  ],
  '분기 규칙 오류: {0}': [
    'Decision rule error: {0}', '分岐ルールのエラー: {0}', '分支规则错误：{0}', '分支規則錯誤：{0}', 'Error en la regla de decisión: {0}', 'Erreur dans la règle de décision : {0}',
  ],
  '분기 {0}에 규칙이나 판단할 에이전트가 필요합니다.': [
    'Decision {0} needs a rule or an agent to decide.', '分岐 {0} にはルールか、判断を行うエージェントが必要です。', '请为分支 {0} 设置规则，或指定负责判断的智能体。', '請為分支 {0} 設定規則，或指定負責判斷的代理程式。', 'La decisión {0} necesita una regla o un agente que decida.', 'La décision {0} nécessite une règle ou un agent pour trancher.',
  ],
  '분기에서 나가는 선마다 조건값이 필요합니다.': [
    'Each connection leaving a decision needs a condition value.', '分岐から出る接続線ごとに条件の値が必要です。', '分支引出的每条连线都需要条件值。', '分支接出的每條連線都需要條件值。', 'Cada conexión que sale de una decisión necesita un valor de condición.', 'Chaque connexion sortant d’une décision doit avoir une valeur de condition.',
  ],
  '조건값 "{0}"이 결과값 목록에 없습니다.': [
    'Condition value "{0}" is missing from the list of outcomes.', '条件の値「{0}」が結果の一覧にありません。', '条件值“{0}”不在结果值列表中。', '條件值「{0}」不在結果值清單中。', 'El valor de condición «{0}» no figura en la lista de resultados.', 'La valeur de condition « {0} » est absente de la liste des résultats.',
  ],
  '결과 "{0}"로 가는 선이 없습니다. 이 결과가 나오면 실행이 실패합니다.': [
    'No connection handles outcome "{0}". The run fails if this outcome occurs.', '結果「{0}」に対応する接続線がありません。この結果になると実行は失敗します。', '没有处理结果“{0}”的连线。出现此结果时，运行会失败。', '沒有處理結果「{0}」的連線。若出現此結果，執行會失敗。', 'Ninguna conexión cubre el resultado «{0}». Si se obtiene ese resultado, la ejecución fallará.', 'Aucune connexion ne prend en charge le résultat « {0} ». Si ce résultat se produit, l’exécution échouera.',
  ],
  '승인 노드에서 나가는 선의 조건은 approved 또는 rejected여야 합니다.': [
    'Connections leaving an approval node must use approved or rejected as their condition.', '承認ノードから出る接続線の条件は、approved または rejected にしてください。', '从批准节点引出的连线必须将条件设为 approved 或 rejected。', '核准節點接出的連線必須將條件設為 approved 或 rejected。', 'Las conexiones que salen de un nodo de aprobación deben usar approved o rejected como condición.', 'Les connexions qui partent d’un nœud d’approbation doivent avoir pour condition approved ou rejected.',
  ],
  '승인 {0}에 approved 경로가 없습니다.': [
    'Approval {0} has no approved path.', '承認 {0} に approved の経路がありません。', '批准 {0} 没有 approved 路径。', '核准 {0} 沒有 approved 路徑。', 'La aprobación {0} no tiene ninguna ruta para approved.', 'L’approbation {0} n’a aucun chemin pour approved.',
  ],
  '승인 {0}에 rejected 경로가 없습니다. 거절하면 실행이 실패로 끝납니다.': [
    'Approval {0} has no rejected path. The run fails if approval is denied.', '承認 {0} に rejected の経路がありません。却下すると実行は失敗します。', '批准 {0} 没有 rejected 路径。如果拒绝批准，运行会失败。', '核准 {0} 沒有 rejected 路徑。若拒絕核准，執行會失敗。', 'La aprobación {0} no tiene ninguna ruta para rejected. Si se deniega, la ejecución fallará.', 'L’approbation {0} n’a aucun chemin pour rejected. En cas de refus, l’exécution échouera.',
  ],
  '{0}는 시작에서 닿지 않습니다.': [
    '{0} cannot be reached from the start node.', '開始ノードから {0} に到達できません。', '从开始节点无法到达 {0}。', '從開始節點無法到達 {0}。', 'No se puede llegar a {0} desde el nodo de inicio.', 'Le nœud de départ ne permet pas d’atteindre {0}.',
  ],
  '{0}에서 끝 노드로 갈 수 없습니다.': [
    'No end node can be reached from {0}.', '{0}から終了ノードに到達できません。', '从 {0} 无法到达任何结束节点。', '從 {0} 無法到達任何結束節點。', 'No se puede llegar a ningún nodo de fin desde {0}.', 'Aucun nœud de fin n’est accessible depuis {0}.',
  ],
  '되돌아가는 경로({0})에 방문 상한(max_visits)이 없습니다.': [
    'The loop ({0}) has no visit limit (max_visits).', 'ループ（{0}）に通過回数の上限（max_visits）がありません。', '循环路径（{0}）没有访问次数上限（max_visits）。', '迴圈路徑（{0}）沒有造訪次數上限（max_visits）。', 'El bucle ({0}) no tiene límite de visitas (max_visits).', 'La boucle ({0}) n’a aucune limite de visites (max_visits).',
  ],
  '{0}의 방문 상한(max_visits)은 1회입니다. 되돌아오면 실행이 중단됩니다.': [
    '{0} has a visit limit (max_visits) of 1. The run stops if it returns to this node.', '{0}の通過回数の上限（max_visits）は1回です。このノードに戻ると実行が停止します。', '{0} 的访问次数上限（max_visits）为 1。再次到达该节点时，运行会停止。', '{0} 的造訪次數上限（max_visits）為 1。再次到達此節點時，執行會停止。', 'El límite de visitas (max_visits) de {0} es 1. Si se vuelve a ese nodo, la ejecución se detendrá.', 'La limite de visites (max_visits) de {0} est de 1. L’exécution s’arrêtera si elle repasse par ce nœud.',
  ],
  '규칙 형식은 <path> [== <json>]입니다.': [
    'Rule syntax: <path> [== <json>]', 'ルールの書式は <path> [== <json>] です。', '规则格式为 <path> [== <json>]。', '規則格式為 <path> [== <json>]。', 'Sintaxis de la regla: <path> [== <json>]', 'Syntaxe de la règle : <path> [== <json>]',
  ],
  '규칙 경로는 inputs. 또는 steps.로 시작해야 합니다.': [
    'The rule path must start with inputs. or steps.', 'ルールのパスは inputs. または steps. で始めてください。', '规则路径必须以 inputs. 或 steps. 开头。', '規則路徑必須以 inputs. 或 steps. 開頭。', 'La ruta de la regla debe empezar por inputs. o steps.', 'Le chemin de la règle doit commencer par inputs. ou steps.',
  ],
  '비교할 값은 JSON이어야 합니다. 문자열은 큰따옴표로 묶으세요.': [
    'The comparison value must be JSON. Put strings in double quotes.', '比較する値は JSON で指定し、文字列は二重引用符で囲んでください。', '比较值必须是 JSON。请用双引号括起字符串。', '比較值必須是 JSON。請用雙引號括住字串。', 'El valor de comparación debe ser JSON. Escribe las cadenas entre comillas dobles.', 'La valeur de comparaison doit être au format JSON. Placez les chaînes entre guillemets droits doubles.',
  ],
  '잘못된 규칙입니다: {0}': [
    'Invalid rule: {0}', '無効なルールです: {0}', '规则无效：{0}', '規則無效：{0}', 'Regla no válida: {0}', 'Règle non valide : {0}',
  ],
  '템플릿 경로 {0}을 찾을 수 없습니다.': [
    'Template path {0} was not found.', 'テンプレートのパス {0} が見つかりません。', '未找到模板路径 {0}。', '找不到範本路徑 {0}。', 'No se encontró la ruta de plantilla {0}.', 'Le chemin de modèle {0} est introuvable.',
  ],
  '{0}: 기대한 타입은 {1}이고 실제 타입은 {2}입니다.': [
    '{0}: expected {1}, got {2}', '{0}: 期待する型は {1} ですが、実際の型は {2} です。', '{0}：应为 {1}，实际为 {2}。', '{0}：預期為 {1}，實際為 {2}。', '{0}: se esperaba {1}, pero se recibió {2}.', '{0} : type attendu {1}, type reçu {2}.',
  ],
  '{0}: {1} 중 하나여야 합니다.': [
    '{0}: must be one of {1}', '{0}: {1} のいずれかにしてください。', '{0}：必须从 {1} 中选择。', '{0}：必須是 {1} 其中一項。', '{0}: el valor debe estar entre {1}.', '{0} : la valeur doit faire partie de {1}.',
  ],
  '{0}: 필수 항목입니다.': [
    '{0}: required', '{0}: 必須項目です。', '{0}：必填项。', '{0}：必填項目。', '{0}: este campo es obligatorio.', '{0} : ce champ est obligatoire.',
  ],
  'room에는 항목 ID와 유한한 x, y 좌표가 필요합니다.': [
    'room requires item IDs and finite x and y coordinates.', 'room には項目のIDと有限の x 座標、y 座標が必要です。', 'room 需要条目 ID 和有限的 x、y 坐标。', 'room 需要項目 ID 和有限的 x、y 座標。', 'room requiere identificadores de elemento y coordenadas x e y finitas.', 'room nécessite des identifiants d’éléments et des coordonnées x et y finies.',
  ],
  'makes에는 kind가 필요하고, 이미지, 카드, 영상이면 ratio와 engine도 필요합니다. 이미지는 엔진 없이 만들 수 없습니다.': [
    'makes requires kind. Images, cards, and videos also require ratio and engine. An image cannot be created without an engine.',
    'makes には kind が必要です。画像、カード、動画には ratio と engine も必要です。エンジンなしでは画像を作れません。',
    'makes 需要 kind。图片、卡片和视频还需要 ratio 和 engine。没有引擎时无法生成图片。',
    'makes 需要 kind。圖片、卡片和影片還需要 ratio 和 engine。沒有引擎時無法產生圖片。',
    'makes requiere kind. Las imágenes, las tarjetas y los vídeos también requieren ratio y engine. Para crear una imagen hace falta un motor.',
    'makes nécessite kind. Les images, les cartes et les vidéos nécessitent aussi ratio et engine. La création d’une image exige un moteur.',
  ],
  'files에는 이 서버가 받은 파일만 20개까지 넣을 수 있습니다.': [
    'files accepts up to 20 files received by this server.', 'files に指定できるのは、このサーバーが受け取ったファイル20個までです。', 'files 最多可包含此服务器收到的 20 个文件。', 'files 最多可包含此伺服器收到的 20 個檔案。', 'files admite hasta 20 archivos recibidos por este servidor.', 'files accepte jusqu’à 20 fichiers reçus par ce serveur.',
  ],
  'control은 pick(options), scale(min, max) 또는 file이어야 합니다.': [
    'control must be pick(options), scale(min, max), or file.', 'control は pick(options)、scale(min, max)、file のいずれかにしてください。', 'control 必须是 pick(options)、scale(min, max) 或 file。', 'control 必須是 pick(options)、scale(min, max) 或 file。', 'control debe ser pick(options), scale(min, max) o file.', 'control doit être pick(options), scale(min, max) ou file.',
  ],
  'link에는 링크할 보드의 ID가 flow로 필요합니다.': [
    'link requires the linked board ID in flow.', 'link の flow には、リンク先のボードのIDが必要です。', '请在 link 的 flow 中填写目标看板的 ID。', '請在 link 的 flow 中填入目標看板的 ID。', 'link requiere el ID del tablero enlazado en flow.', 'link nécessite l’identifiant du tableau lié dans flow.',
  ],
  '보드 링크(link)는 그룹에만 둘 수 있습니다.': [
    'Only groups can have a board link (link).', 'ボードへのリンク（link）を設定できるのはグループだけです。', '看板链接（link）只能放在组中。', '看板連結（link）只能放在群組中。', 'Solo los grupos pueden tener un enlace a un tablero (link).', 'Seuls les groupes peuvent contenir un lien vers un tableau (link).',
  ],
  '{0}: 그룹 {1}에서 소속 관계가 순환합니다.': [
    '{0}: group membership forms a cycle at {1}.', '{0}: グループ {1} の所属関係が循環しています。', '{0}：组 {1} 的归属关系形成了循环。', '{0}：群組 {1} 的隸屬關係形成迴圈。', '{0}: la pertenencia al grupo {1} forma un ciclo.', '{0} : l’appartenance au groupe {1} crée un cycle.',
  ],
  '{0}: {1}은 그룹 노드여야 합니다.': [
    '{0}: {1} must be a group node.', '{0}: {1} はグループノードである必要があります。', '{0}：{1} 必须是组节点。', '{0}：{1} 必須是群組節點。', '{0}: {1} debe ser un nodo de grupo.', '{0} : {1} doit être un nœud de groupe.',
  ],
  '{0}: 다른 보드를 링크한 그룹 {1}에는 노드를 넣을 수 없습니다.': [
    '{0}: group {1} links to another board and cannot contain nodes.', '{0}: 別のボードにリンクしているグループ {1} にノードは入れられません。', '{0}：无法将节点放入已链接其他看板的组 {1}。', '{0}：無法將節點放入已連結其他看板的群組 {1}。', '{0}: el grupo {1} enlaza con otro tablero y no puede contener nodos.', '{0} : le groupe {1} est lié à un autre tableau et ne peut pas contenir de nœuds.',
  ],
  '{0}: node.id가 필요합니다.': [
    '{0}: node.id is required.', '{0}: node.id が必要です。', '{0}：必须提供 node.id。', '{0}：必須提供 node.id。', '{0}: node.id es obligatorio.', '{0} : node.id est obligatoire.',
  ],
  '{0}: 노드 {1}이 이미 있습니다.': [
    '{0}: node {1} already exists.', '{0}: ノード {1} はすでに存在します。', '{0}：节点 {1} 已存在。', '{0}：節點 {1} 已存在。', '{0}: el nodo {1} ya existe.', '{0} : le nœud {1} existe déjà.',
  ],
  '{0}: 노드 {1}을 찾을 수 없습니다.': [
    '{0}: node {1} was not found.', '{0}: ノード {1} が見つかりません。', '{0}：未找到节点 {1}。', '{0}：找不到節點 {1}。', '{0}: no se encontró el nodo {1}.', '{0} : le nœud {1} est introuvable.',
  ],
  '{0}: 노드가 들어 있는 그룹 {1}에는 보드를 링크할 수 없습니다.': [
    '{0}: group {1} already contains nodes and cannot link to another board.', '{0}: ノードが入っているグループ {1} にはボードをリンクできません。', '{0}：组 {1} 已包含节点，无法链接其他看板。', '{0}：群組 {1} 已包含節點，無法連結其他看板。', '{0}: el grupo {1} ya contiene nodos y no se puede enlazar a otro tablero.', '{0} : le groupe {1} contient déjà des nœuds et ne peut pas être lié à un autre tableau.',
  ],
  '{0}: edge.id가 필요합니다.': [
    '{0}: edge.id is required.', '{0}: edge.id が必要です。', '{0}：必须提供 edge.id。', '{0}：必須提供 edge.id。', '{0}: edge.id es obligatorio.', '{0} : edge.id est obligatoire.',
  ],
  '{0}: 연결선 {1}이 이미 있습니다.': [
    '{0}: connection {1} already exists.', '{0}: 接続線 {1} はすでに存在します。', '{0}：连线 {1} 已存在。', '{0}：連線 {1} 已存在。', '{0}: la conexión {1} ya existe.', '{0} : la connexion {1} existe déjà.',
  ],
  '{0}: 연결선 양 끝의 노드가 모두 필요합니다.': [
    '{0}: both endpoint nodes are required.', '{0}: 接続線の両端にノードが必要です。', '{0}：连线两端都必须有节点。', '{0}：連線兩端都必須有節點。', '{0}: se necesita un nodo en cada extremo de la conexión.', '{0} : un nœud est nécessaire à chaque extrémité de la connexion.',
  ],
  '{0}: 연결선 {1}을 찾을 수 없습니다.': [
    '{0}: connection {1} was not found.', '{0}: 接続線 {1} が見つかりません。', '{0}：未找到连线 {1}。', '{0}：找不到連線 {1}。', '{0}: no se encontró la conexión {1}.', '{0} : la connexion {1} est introuvable.',
  ],
  '{0}: 알 수 없는 연산입니다.': [
    '{0}: unknown operation.', '{0}: 不明な操作です。', '{0}：未知操作。', '{0}：未知的操作。', '{0}: operación desconocida.', '{0} : opération inconnue.',
  ],
  'presets에는 이름과 값이 필요합니다.': [
    'presets requires names and values.', 'presets には名前と値が必要です。', 'presets 需要名称和值。', 'presets 需要名稱與值。', 'presets requiere nombres y valores.', 'presets nécessite des noms et des valeurs.',
  ],
  '이 단계가 든 보드의 목표: {0}': [
    'Goal of the board containing this step: {0}', 'このステップがあるボードの目標: {0}', '此步骤所在看板的目标：{0}', '此步驟所在看板的目標：{0}', 'Objetivo del tablero que contiene este paso: {0}', 'Objectif du tableau qui contient cette étape : {0}',
  ],
} as const;
