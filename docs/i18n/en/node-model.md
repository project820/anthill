# Node and connection rules

## Anthill's rules

### Boards

- Anthill uses one board type for mapping ideas and running work.
- A node starts as an idea. Assign it to someone or something to make it a work step.
- Older workflow boards convert to the same format when opened. Their nodes and connections stay in place.

### Nodes and ports

- Nodes can have any number of inputs and outputs. Each has a name, a description, and a value type.
- In horizontal layouts, inputs are on the left and outputs are on the right. In vertical layouts, inputs are on top and outputs are on the bottom.
- A single unnamed port has no label. When there are multiple ports, Anthill numbers unnamed ones, such as “Input 1.”
- Removing a port moves its connections to the neighboring port. Duplicate connections merge into one.
- Ports with different value types cannot connect. A connection is allowed if either port has no type.
- A decision node's outputs are result values. Renaming a port changes its result value. Removing it also removes edges for that result.
- An approval node has outputs for approval and rejection. When the node already has two named outputs, Anthill uses those.

### Connections

- Users can drag the ends and the handle. Anthill draws the rest of the path.
- When there are no cards to avoid, the connection forms one S-curve regardless of where the handle is placed.
- A connection runs through the middle of the gap between cards. If another connection uses the same gap, the path shifts slightly to the side.
- The handle chooses which side of a card the connection passes. Selecting the connection shows a dashed guide through its handle.
- Anthill stores the handle as an offset from the midpoint of the two ends. If the nodes move, the handle follows and the connection finds a new gap.
- A connection that goes back around uses rounded corners on its way out and back in.
- At a crossing, the steeper connection hops over the other in a semicircle. A horizontal connection hops over two parallel connections in one span. Anthill omits hops on boards with more than 250 connections.
- A connection directly to a node inside a group is drawn above the group's background and title bar. A small circle marks where it crosses the border.
- Connections have three color modes. Automatic adjusts the theme color to a contrast ratio of at least 4.5 against the background. Node colors blend the colors of the two nodes. Theme color uses that color as defined.
- Switching between horizontal and vertical layouts rotates the handles too. **Arrange** clears manual handle positions.
- Right-click a handle or select **Arrange** to restore automatic routing. Double-click a handle to edit the connection's name.

### Groups

- Groups act as folders. Grouping or ungrouping preserves the positions of the nodes and connections inside.
- Dragging the title bar moves all the nodes in the group. You can drag nodes in or out.
- Groups can have inputs and outputs. A collapsed group becomes one card.
- **Arrange** lines up individual nodes inside a group in a single row.

### Linked boards

- A link is a group that points to another board. All links share the same original content.
- Edit the linked content on the original board. Selection, dragging, and connections target the whole link.
- Links have no additional ports. An incoming connection represents all first steps on the original board, and an outgoing connection represents all final steps.
- If the original grows, neighboring nodes move aside. Their new positions are saved on the next edit.
- Anthill expands up to six levels of links and up to 5,000 nodes. If a link exceeds either limit, Anthill displays the reason and prevents the board from running.
- If the original uses a different direction, Anthill rotates the link to match the containing board. The original keeps its direction.

### Pins

- Pinned nodes and groups hold their position during arrangement, arrow-key moves, dragging, and nearby expansions or collapses.
- Other nodes move around pinned nodes and groups.
- A pin is relative to the group containing the node. Moving the group moves the pinned node too.
- Copying a group leaves the pins behind.

### Running a board

- The **Run** tab starts with one text box. Describe the result you want, and Anthill suggests who should do each step, which model to use, and what to do.
- **Refine with AI** rewrites your text as a goal with conditions and asks up to three questions about missing information. You can restore the original text.
- A proposal changes the board only when you apply it. One undo reverses the full proposal.
- On a board without a connected workflow, Anthill also creates the steps. If a workflow is already connected, Anthill configures the existing steps.
- Drag to select nodes, then select **Suggest a structure** to configure just those nodes.
- Anthill saves the text on the board and passes it to each agent step as the overall goal during the run.
- People can leave a message at a review step. That message becomes the step's result.
- Up to three independent agent steps can run in parallel.
- Anyone signed in can run a board and review steps. Only the owner can approve computer commands.

- The run follows the board as drawn. The node and connection IDs match, so progress appears on the same canvas.
- Anthill adds start and end nodes automatically if you have not drawn your own.
- If a step on the execution path has no assignee, the **Run** tab asks you to assign it before proceeding.
- All connections that split or merge at a group's inputs and outputs become execution paths. A connection touching a group without a port refers to all the group's first or last steps, as appropriate.
- A step with several incoming connections waits for every connection that can reach it.
- A loop must contain a decision or an approval. Anthill flags loops without one before running. The default limit is five repetitions. Change it in **Properties**.
- A **Write it yourself** step passes its text to the next step as its result. If the text is empty, Anthill tells you before the run starts.
- Agent steps can start as soon as the run begins.
- The agents for these steps are Codex, Claude Code, and Grok. Nodes previously assigned to Antigravity stay on the board and require a new model selection before running.
- A note on an execution path is passed through without work. Unconnected ideas and notes stay off the execution path. An assigned step runs even without a connection.
- The run history excludes private text from the original, including text from linked boards.
- An outgoing connection from a group that ends with approval continues when approved. If the group ends with a decision, a labeled connection follows the named result. An unnamed connection follows any remaining results. If none remain, it follows the first output's result.
- Start and end nodes inside a linked board act as pass-throughs. Steps run in the Mac folder of the board that contains the link.

### Invited editors

- On boards without work steps, invited editors can name and describe ports.
- On boards with work steps, invited editors cannot change ports, groups, or run settings.
- Invited editors cannot add or remove board links or see an original board's title or content.

### Board list

- A project is a named collection of boards. Connecting a folder is optional. Disbanding the project keeps its boards.
- A board can belong to only one project. Pinned boards appear at the top.
- The expanded list shows up to 30 boards. Show more or press ⌘K to search, including text inside nodes.

## Code locations

| Rule | File |
|---|---|
| Add, name, reorder, and remove ports | `packages/web/src/portCommands.ts` |
| Open older boards | `packages/web/src/asBoard.ts` |
| Turn an idea into a work step | `packages/web/src/work.ts` |
| Connection routing | `packages/web/src/branchCurve.ts` |
| Crossing hops and border circles | `packages/web/src/wireHops.ts` |
| Model selection | `packages/web/src/modelChoice.ts` |
| Projects and search | `packages/server/src/shelf.ts`, `packages/web/src/shelf.ts` |
| Positions, arrangement, and pins | `packages/web/src/islands.ts` |
| Groups | `packages/web/src/groupEdit.ts` |
| Expanding linked boards and filtering edits before saving | `packages/core/src/boardLinks.ts` |
| Reading linked boards and preventing cycles | `packages/server/src/board-links.ts`, `packages/web/src/boardLinks.ts` |
| Computing the execution view | `packages/core/src/runView.ts` |
| Templates | `packages/core/src/templates.ts` |
