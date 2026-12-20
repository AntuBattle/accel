import InfinitaryKit
import SwiftUI

/// A parent's whole parts tree under its goal, as the Mac's record draws it (src/renderer/src/cards/RecordTree.tsx;
/// INA-29, the captain: "a proper hierarchical task view"): its parts grouped Now, Later and Done, each opening onto
/// its own parts at any depth, then the captain's choices on the cards of tasks in it. Pressing a part opens its
/// record; a twist opens or closes the parts under it. The layout is `PhoneRecordTree`'s, replayed against the Mac's.
struct PhoneRecordTreeView: View {
    let layout: PhoneRecordTree
    let rootID: String
    let rootKey: String
    let openPart: (PhoneTaskTree.Node) -> Void
    @State private var chosen: [String: Bool] = [:]

    var body: some View {
        VStack(alignment: .leading, spacing: PhoneTheme.space3) {
            ForEach(PhoneRecordTree.Section.allCases, id: \.self) { section in
                let rows = layout.rows(section, chosen: chosen)
                if !rows.isEmpty {
                    VStack(alignment: .leading, spacing: 0) {
                        PhoneFactLabel(text: PhoneRecordTree.title(section)).accessibilityAddTraits(.isHeader)
                        ForEach(rows) { row in treeRow(row) }
                    }.accessibilityElement(children: .contain).accessibilityIdentifier("task-record-tree-\(section.rawValue)")
                }
            }
            decisions
        }.accessibilityElement(children: .contain).accessibilityLabel(PhoneMessages.recordTreeLabel())
            .accessibilityIdentifier("task-record-tree")
    }

    private func treeRow(_ row: PhoneRecordTree.Row) -> some View {
        HStack(spacing: 0) {
            Button {
                guard row.expandable else { return }
                chosen[row.id] = !row.open
            } label: {
                Text(row.expandable ? "▸" : "").font(PhoneFont.caption).foregroundStyle(PhoneTheme.muted)
                    .rotationEffect(.degrees(row.expandable && row.open ? 90 : 0))
                    .frame(width: 28, height: 44).contentShape(Rectangle())
            }.buttonStyle(.plain).disabled(!row.expandable).accessibilityHidden(true)
                .accessibilityIdentifier("task-record-tree-twist-\(row.node?.key ?? row.id)")
            if let node = row.node {
                Button { openPart(node) } label: {
                    HStack(alignment: .firstTextBaseline, spacing: PhoneTheme.space2) {
                        PhoneTaskMark(status: node.reading).alignmentGuide(.firstTextBaseline) { $0[VerticalAlignment.center] + 4 }
                        VStack(alignment: .leading, spacing: 2) {
                            Text(node.title).foregroundStyle(node.isClosed ? PhoneTheme.secondary : PhoneTheme.text)
                                .fixedSize(horizontal: false, vertical: true)
                            HStack(spacing: PhoneTheme.space2) {
                                Text(node.key).font(PhoneFont.mono).foregroundStyle(PhoneTheme.muted)
                                Text(node.word).font(PhoneFont.caption).foregroundStyle(PhoneTheme.muted)
                            }
                            if let wait = node.wait, !node.isClosed {
                                Text(wait).font(PhoneFont.caption).foregroundStyle(PhoneTheme.secondary)
                                    .fixedSize(horizontal: false, vertical: true)
                            }
                        }
                        Spacer(minLength: 0)
                    }.frame(minHeight: 44, alignment: .leading).contentShape(Rectangle())
                }.buttonStyle(.plain).accessibilityElement(children: .combine)
                    .accessibilityLabel("\(node.title), \(node.key), \(node.reading.label)")
                    .accessibilityIdentifier("task-record-tree-row-\(node.key)")
            } else {
                Text(PhoneMessages.recordTreeStopped(count: row.stopped)).foregroundStyle(PhoneTheme.secondary)
                    .frame(minHeight: 44, alignment: .leading)
                    .accessibilityIdentifier("task-record-tree-stopped")
                Spacer(minLength: 0)
            }
        }.padding(.leading, CGFloat(row.level - 1) * 16)
    }

    @ViewBuilder private var decisions: some View {
        let list = layout.decisions(rootKey: rootKey, rootId: rootID)
        if !list.isEmpty {
            VStack(alignment: .leading, spacing: PhoneTheme.space2) {
                PhoneFactLabel(text: PhoneMessages.recordTreeDecisions()).accessibilityAddTraits(.isHeader)
                ForEach(list) { decision in
                    VStack(alignment: .leading, spacing: 2) {
                        HStack(spacing: PhoneTheme.space2) {
                            Text(decision.key).font(PhoneFont.mono).foregroundStyle(PhoneTheme.muted)
                            Text(decision.card).foregroundStyle(PhoneTheme.text).fixedSize(horizontal: false, vertical: true)
                        }
                        ForEach(decision.lines, id: \.self) { line in
                            Text(line).font(PhoneFont.caption).foregroundStyle(PhoneTheme.secondary)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                    }.accessibilityElement(children: .combine).accessibilityIdentifier("task-record-tree-choice-\(decision.id)")
                }
            }.accessibilityElement(children: .contain).accessibilityIdentifier("task-record-tree-decisions")
        }
    }
}
