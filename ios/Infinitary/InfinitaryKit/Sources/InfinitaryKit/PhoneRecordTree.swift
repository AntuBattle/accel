import Foundation

/// A parent's whole parts tree as the Mac's record sends it (`taskTreeSchema`, src/shared/tasks.ts): every task under
/// it at any depth, each after its parent in filing order, and the captain's choices on their cards. Absent on a task
/// with no parts and from an older Mac, where the record keeps its parts count alone.
public struct PhoneTaskTree: Decodable, Equatable, Sendable {
    public let nodes: [Node]
    public let choices: [Choice]

    public struct Node: Decodable, Equatable, Identifiable, Sendable {
        public let id: String
        /// The task it is a part of; a direct part names the record.
        public let parentId: String
        public let key: String
        public let title: String
        public let status: String
        /// The Tasks panel group; nil for work the panel never lists, such as a dropped part.
        public let group: String?
        public let mark: String
        public let word: String
        public let wait: String?
        public var isClosed: Bool { status == "done" || status == "dropped" }
        /// The mark the Tasks list draws for it, from the Mac's own reading of the part.
        public var reading: PhoneTaskFacts.Status {
            PhoneTaskFacts.Status(mark: mark, word: word, reason: wait ?? "", outOfReach: false, wait: nil, since: nil, waitsOn: nil)
        }
    }

    public struct Choice: Decodable, Equatable, Sendable {
        public let taskId: String
        public let cardId: String
        public let cardTitle: String
        public let chosen: String?
        public let answers: [Answer]
        public let at: Double
        public struct Answer: Decodable, Equatable, Sendable { public let question: String; public let labels: [String] }
    }
}

/// How the record lays that tree out, the Mac's `treeLayout` (src/renderer/src/cards/RecordTree.tsx): the record's
/// direct parts grouped Now (started, queued or waiting on the captain), Later (waits for the captain's Start) and Done
/// (closed), each opening onto its own parts at any depth, the dropped ones folded into one Stopped row at the end of Done.
public struct PhoneRecordTree: Equatable, Sendable {
    public enum Section: String, CaseIterable, Sendable { case now, later, done }

    /// The id of the Stopped fold's row, which stands for no task.
    public static let stoppedID = "stopped"

    /// One row the list shows: a part, or the fold of the stopped ones (`node` nil).
    public struct Row: Identifiable, Equatable, Sendable {
        public let id: String
        public let level: Int
        public let node: PhoneTaskTree.Node?
        /// How many stopped parts the fold holds, on its row only.
        public let stopped: Int
        public let expandable: Bool
        public let open: Bool
    }

    private struct Entry: Sendable {
        let level: Int
        let node: PhoneTaskTree.Node?
        let children: [String]
    }

    public let tree: PhoneTaskTree
    private let entries: [String: Entry]
    private let tops: [Section: [String]]
    private let openUnder: Set<String>

    public init(rootId: String, tree: PhoneTaskTree) {
        self.tree = tree
        var byParent: [String: [PhoneTaskTree.Node]] = [:]
        for node in tree.nodes { byParent[node.parentId, default: []].append(node) }
        let nodeById = Dictionary(tree.nodes.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        var openUnder = Set<String>()
        for node in tree.nodes where !node.isClosed {
            var seen: Set<String> = [node.id]
            var up = nodeById[node.parentId]
            while let parent = up, seen.insert(parent.id).inserted {
                openUnder.insert(parent.id)
                up = nodeById[parent.parentId]
            }
        }
        var entries: [String: Entry] = [:]
        func add(_ node: PhoneTaskTree.Node, _ level: Int) {
            guard entries[node.id] == nil else { return }
            let kids = byParent[node.id] ?? []
            entries[node.id] = Entry(level: level, node: node, children: kids.map(\.id))
            for kid in kids { add(kid, level + 1) }
        }
        var tops: [Section: [String]] = [.now: [], .later: [], .done: []]
        var stopped: [PhoneTaskTree.Node] = []
        for node in byParent[rootId] ?? [] {
            let section = Self.section(of: node, openUnder: openUnder)
            if section == .done && node.status == "dropped" { stopped.append(node); continue }
            add(node, 1)
            tops[section, default: []].append(node.id)
        }
        if !stopped.isEmpty {
            entries[Self.stoppedID] = Entry(level: 1, node: nil, children: stopped.map(\.id))
            for node in stopped { add(node, 2) }
            tops[.done, default: []].append(Self.stoppedID)
        }
        self.entries = entries
        self.tops = tops
        self.openUnder = openUnder
    }

    /// Closed work lists in Done, work that waits for the captain's Start in Later, the rest in Now. A closed part with
    /// open work under it stays in Now, so that work is not hidden behind Done.
    private static func section(of node: PhoneTaskTree.Node, openUnder: Set<String>) -> Section {
        if node.isClosed { return openUnder.contains(node.id) ? .now : .done }
        return node.group == "backlog" ? .later : .now
    }

    /// Whether a row is open: the captain's own choice for it, else open while the part or work under it is open.
    public func isOpen(_ id: String, chosen: [String: Bool]) -> Bool {
        if let set = chosen[id] { return set }
        guard let node = entries[id]?.node else { return false }
        return !node.isClosed || openUnder.contains(node.id)
    }

    /// A section's rows in the order the eye reads them: each, then its parts while it is open.
    public func rows(_ section: Section, chosen: [String: Bool] = [:]) -> [Row] {
        var out: [Row] = []
        func walk(_ id: String) {
            guard let entry = entries[id] else { return }
            let open = isOpen(id, chosen: chosen)
            out.append(Row(id: id, level: entry.level, node: entry.node,
                           stopped: entry.node == nil ? entry.children.count : 0,
                           expandable: !entry.children.isEmpty, open: open))
            if open { for child in entry.children { walk(child) } }
        }
        for id in tops[section] ?? [] { walk(id) }
        return out
    }

    /// The section's heading, in the catalog's words.
    public static func title(_ section: Section) -> String {
        switch section {
        case .now: PhoneMessages.recordTreeNow()
        case .later: PhoneMessages.recordTreeLater()
        case .done: PhoneMessages.recordTreeDone()
        }
    }

    /// One choice as the Decisions list reads it: the key of the task whose card it was, the card, what was chosen and
    /// each answer.
    public struct Decision: Identifiable, Equatable, Sendable {
        public let id: String
        public let key: String
        public let card: String
        public let lines: [String]
    }

    public func decisions(rootKey: String, rootId: String) -> [Decision] {
        var keyOf = Dictionary(tree.nodes.map { ($0.id, $0.key) }, uniquingKeysWith: { first, _ in first })
        keyOf[rootId] = rootKey.isEmpty ? rootId : rootKey
        return tree.choices.map { choice in
            var lines: [String] = []
            if let chosen = choice.chosen { lines.append(PhoneMessages.recordTreeChose(label: chosen)) }
            for answer in choice.answers {
                lines.append(PhoneMessages.recordTreeAnswer(labels: answer.labels.joined(separator: ", "), question: answer.question))
            }
            return Decision(id: choice.cardId, key: keyOf[choice.taskId] ?? choice.taskId, card: choice.cardTitle, lines: lines)
        }
    }
}
