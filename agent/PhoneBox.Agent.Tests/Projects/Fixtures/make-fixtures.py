"""Writes the project readers' test answers: made-up data in each service's real shape (Task 1 of the project pages
plan). Run it from this folder to regenerate: python3 make-fixtures.py. "Now" is Tuesday 1 December 2026, 10:30 IST
(05:00 UTC), during market hours. Names, amounts and ids are invented."""
import json
import os
from datetime import date, datetime, timedelta, timezone

HERE = os.path.dirname(os.path.abspath(__file__))
NOW = datetime(2026, 12, 1, 5, 0, tzinfo=timezone.utc)
TODAY = date(2026, 12, 1)
EPOCH = NOW.timestamp()


def write(source, name, body):
    os.makedirs(os.path.join(HERE, source), exist_ok=True)
    with open(os.path.join(HERE, source, name + '.json'), 'w', encoding='utf-8') as f:
        json.dump(body, f, indent=1, ensure_ascii=False)
        f.write('\n')


def envelope(data):
    return {'data': data, 'meta': {'apiVersion': 'v1'}, 'requestId': 'req_fixture'}


def months_back(n):
    """yyyy-MM for the month n months before December 2026."""
    y, m = 2026, 12 - n
    while m <= 0:
        m += 12
        y -= 1
    return y, m


# ------------------------------------------------------------------ Track-IT
MONTHS = [months_back(11 - i) for i in range(12)]  # Jan 2026 … Dec 2026
MMM = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
values = [1850000, 1880000, 1835000, 1902000, 1960000, 1990000, 2010000, 2075000, 2101000, 2150000, 2215000, 2237000]
unreal = [210000, 228000, 190000, 246000, 288000, 301000, 305000, 352000, 361000, 392000, 437000, 452000]
realised = {(2026, 4): 12000, (2026, 8): 6500, (2026, 11): 9200}
analytics = {
    'range': {'from': '2026-01-01', 'to': '2026-12-01'},
    'invested': 1785000, 'currentValue': 2237000, 'unrealisedPnl': 452000, 'realisedPnl': 27700,
    'todaysPnl': 20390, 'todaysPnlPercent': 0.92, 'monthlyGrowthPercent': 1.0, 'xirrPercent': 18.4,
    'monthly': {
        'realisedPnl': [{'period': f'{y}-{m:02d}', 'value': realised.get((y, m), 0)} for y, m in MONTHS],
        'unrealisedPnl': [{'period': f'{MMM[m - 1]} {y}', 'value': u} for (y, m), u in zip(MONTHS, unreal)],
        'currentValue': [{'period': f'{y}-{m:02d}', 'value': v} for (y, m), v in zip(MONTHS, values)],
    },
}
write('trackit', 'analytics', envelope(analytics))
empty_monthly = {k: [{'period': p['period'], 'value': 0} for p in v] for k, v in analytics['monthly'].items()}
write('trackit', 'analytics-empty', envelope({**analytics, 'invested': 0, 'currentValue': 0, 'unrealisedPnl': 0, 'realisedPnl': 0,
                                               'todaysPnl': 0, 'todaysPnlPercent': 0, 'monthlyGrowthPercent': 0, 'xirrPercent': 0,
                                               'monthly': empty_monthly}))


def holding(t, name, qty, avg, last, day_amt, day_pct):
    inv, cur = qty * avg, qty * last
    return {'ticker': t, 'name': name, 'exchange': 'NSE', 'quantity': qty, 'averagePrice': avg, 'invested': inv,
            'lastPrice': last, 'currentValue': cur, 'unrealisedPnl': cur - inv, 'unrealisedPnlPercent': round((cur - inv) / inv * 100, 2),
            'todaysChange': day_amt, 'todaysChangePercent': day_pct, 'members': ['m_1']}


holdings = [
    holding('RELIANCE', 'Reliance Industries', 120, 2410, 2875, 4140, 1.21),
    holding('TCS', 'Tata Consultancy Services', 80, 3520, 4210, -2560, -0.75),
    holding('HDFCBANK', 'HDFC Bank', 200, 1490, 1712, 3800, 1.12),
    holding('INFY', 'Infosys', 150, 1380, 1902, 7650, 2.75),
    holding('TATAMOTORS', 'Tata Motors', 300, 640, 982, -5100, -1.70),
    holding('ITC', 'ITC', 500, 382, 471, 1150, 0.49),
    holding('BAJFINANCE', 'Bajaj Finance', 30, 6100, 7240, 6290, 2.98),
]
write('trackit', 'holdings', envelope(holdings))
write('trackit', 'holdings-empty', envelope([]))
write('trackit', 'me', envelope({'apiVersion': 'v1', 'key': {'id': 'key_1', 'name': 'PhoneBox', 'scopes': ['stocks', 'cash'],
                                                             'expiresAt': '2027-11-30T18:30:00.000Z'}, 'workspace': {'name': 'Home'}}))

daily = []
spent_by_day = {0: 1240, 1: 860, 2: 3150, 3: 420, 4: 0, 5: 2275, 6: 1180}
for back in range(183, -1, -1):
    d = TODAY - timedelta(days=back)
    daily.append({'date': d.isoformat(), 'spent': spent_by_day.get(back, 900 + (back * 37) % 1500)})
dash_monthly = []
for i in range(6):
    y, m = months_back(5 - i)
    dash_monthly.append({'period': f'{y}-{m:02d}', 'income': 185000 if i < 5 else 0, 'expense': [112000, 98000, 131000, 104500, 118200, 2100][i],
                         'net': 0, 'cashBalance': 412000 + i * 15000})
for r in dash_monthly:
    r['net'] = r['income'] - r['expense']
write('trackit', 'dashboard', envelope({'range': {'from': '2026-07-01', 'to': '2026-12-01'},
                                        'summary': {'income': 925000, 'expense': 565800, 'netSavings': 359200, 'cashBalance': 487000, 'transactionCount': 412},
                                        'monthly': dash_monthly, 'daily': daily,
                                        'topCategories': [{'categoryId': 'c_rent', 'name': 'Rent', 'total': 228000, 'percent': 40.3}]}))
write('trackit', 'dashboard-empty', envelope({'range': {'from': '2026-07-01', 'to': '2026-12-01'},
                                              'summary': {'income': 0, 'expense': 0, 'netSavings': 0, 'cashBalance': 0, 'transactionCount': 0},
                                              'monthly': [], 'daily': [], 'topCategories': []}))
cats = [('c_rent', 'Rent', 38000), ('c_food', 'Groceries', 14250), ('c_eat', 'Eating out', 9800), ('c_travel', 'Travel', 8400),
        ('c_bills', 'Bills', 6120), ('c_health', 'Health', 3400), ('c_misc', 'Everything else', 20850)]
total = sum(c[2] for c in cats)
write('trackit', 'categories', envelope({'range': {'from': '2026-11-02', 'to': '2026-12-01'}, 'expense': total,
                                         'categories': [{'categoryId': i, 'name': n, 'total': t, 'percent': round(t / total * 100, 1)}
                                                        for i, n, t in sorted(cats, key=lambda c: c[2])]}))
write('trackit', 'categories-empty', envelope({'range': {'from': '2026-11-02', 'to': '2026-12-01'}, 'expense': 0, 'categories': []}))
txns = [('t1', '2026-12-01', 'expense', 1240, 'c_food', 'Groceries', 'a_sav', False),
        ('t2', '2026-11-30', 'expense', 860, 'c_eat', 'Eating out', 'a_card', False),
        ('t3', '2026-11-30', 'income', 185000, 'c_salary', 'Salary', 'a_sav', False),
        ('t4', '2026-11-29', 'expense', 3150, 'c_travel', 'Travel', 'a_card', False),
        ('t5', '2026-11-29', 'transfer', 20000, 'c_xfer', 'Transfer', 'a_sav', True),
        ('t6', '2026-11-28', 'expense', 420, 'c_bills', 'Bills', 'a_wallet', False)]
write('trackit', 'transactions', envelope([{'id': i, 'memberId': 'm_1', 'accountId': a, 'date': d, 'type': ty, 'amount': amt,
                                            'categoryId': ci, 'category': cn, 'isTransfer': tr, 'isRecurring': False}
                                           for i, d, ty, amt, ci, cn, a, tr in txns]))
write('trackit', 'accounts', envelope([
    {'id': 'a_sav', 'memberId': 'm_1', 'name': 'Savings', 'type': 'savings', 'bank': 'HDFC Bank', 'numberLast4': '4821', 'openingBalance': 100000, 'currentBalance': 342000, 'isActive': True},
    {'id': 'a_cur', 'memberId': 'm_1', 'name': 'Current', 'type': 'current', 'bank': 'ICICI Bank', 'numberLast4': '0937', 'openingBalance': 50000, 'currentBalance': 129500, 'isActive': True},
    {'id': 'a_wallet', 'memberId': 'm_1', 'name': 'Wallet', 'type': 'wallet', 'bank': 'Paytm', 'numberLast4': None, 'openingBalance': 0, 'currentBalance': 15500, 'isActive': True},
    {'id': 'a_card', 'memberId': 'm_1', 'name': 'Credit card', 'type': 'credit', 'bank': 'HDFC Bank', 'numberLast4': '7712', 'openingBalance': 0, 'currentBalance': -18400, 'isActive': True},
    {'id': 'a_old', 'memberId': 'm_1', 'name': 'Old savings', 'type': 'savings', 'bank': 'SBI', 'numberLast4': '1188', 'openingBalance': 0, 'currentBalance': 900, 'isActive': False},
]))

# ------------------------------------------------------------------ AI dev platform
T = EPOCH
write('aidev', 'state', {
    'accounts': [{'id': 'claude-01', 'provider': 'claude', 'label': 'Claude Max'}, {'id': 'codex-01', 'provider': 'codex', 'label': 'Codex Pro'}],
    'workspaces': [{'id': 'ws1', 'workflow_id': 'wf1'}, {'id': 'ws2', 'workflow_id': 'wf2'}],
    'jobs': [
        {'id': 'job1', 'account_id': 'claude-01', 'workspace_id': 'ws1', 'workflow_id': 'wf1', 'workflow_role': 'builder', 'state': 'running', 'started': T - 840, 'prompt': 'Build the widget…', 'model': 'opus'},
        {'id': 'job2', 'account_id': 'codex-01', 'workspace_id': 'ws2', 'workflow_id': 'wf2', 'workflow_role': 'reviewer', 'state': 'running', 'started': T - 300, 'prompt': 'Review…', 'model': 'gpt'},
        {'id': 'job0', 'account_id': 'claude-01', 'workspace_id': 'ws1', 'workflow_id': 'wf0', 'workflow_role': 'builder', 'state': 'succeeded', 'started': T - 7200, 'prompt': 'Old…', 'model': 'opus'},
    ],
    'workflows': [{'id': 'wf1', 'task': 'Add ETag cache to the reader', 'coordination_task_id': 't1', 'state': 'running'},
                  {'id': 'wf2', 'task': 'Fix invoice PDF footer on A5', 'coordination_task_id': 't2', 'state': 'running'}],
    'parallelism': 3, 'running': 2,
    'coordination': {
        'projects': [{'id': 'p1', 'name': 'track-it', 'mode': 'running'}, {'id': 'p2', 'name': 'export-invoice', 'mode': 'running'},
                     {'id': 'p3', 'name': 'cadence', 'mode': 'paused'}, {'id': 'p4', 'name': 'phonebox', 'mode': 'draining'}],
        'tasks': [
            {'id': 't1', 'project_id': 'p1', 'title': 'Add ETag cache to the reader', 'state': 'running', 'display_state': 'running', 'updated': T - 840, 'publication': None},
            {'id': 't2', 'project_id': 'p2', 'title': 'Fix invoice PDF footer on A5', 'state': 'running', 'display_state': 'running', 'updated': T - 300, 'publication': None},
            {'id': 't3', 'project_id': 'p1', 'title': 'Monthly report export', 'state': 'ready', 'display_state': 'ready', 'updated': T - 4000, 'publication': None},
            {'id': 't4', 'project_id': 'p3', 'title': 'Agenda rollover at midnight', 'state': 'ready', 'display_state': 'blocked', 'updated': T - 5000, 'publication': None},
            {'id': 't5', 'project_id': 'p1', 'title': 'Holdings sort by day change', 'state': 'done', 'display_state': 'done', 'updated': T - 3600,
             'publication': {'state': 'published', 'commit_sha': '9f3c2a1d4b5e6f708192a3b4c5d6e7f8091a2b3c', 'error': None}},
            {'id': 't6', 'project_id': 'p2', 'title': 'GST rounding on credit notes', 'state': 'done', 'display_state': 'done', 'updated': T - 90000,
             'publication': {'state': 'published', 'commit_sha': '1111111aaaaaaa', 'error': None}},
        ],
        'decisions': [
            {'id': 'd1', 'task_id': 't3', 'urgency': 'normal', 'question': 'Should the export include closed accounts?', 'state': 'pending', 'due': T + 7200, 'overdue': False},
            {'id': 'd2', 'task_id': 't4', 'urgency': 'high', 'question': 'Roll unfinished todos into today or leave them?', 'state': 'pending', 'due': T - 1800, 'overdue': True},
            {'id': 'd3', 'task_id': 't5', 'urgency': 'normal', 'question': 'Answered already', 'state': 'answered', 'due': T - 9000, 'overdue': False},
        ],
    },
})
write('aidev', 'state-empty', {'accounts': [], 'workspaces': [], 'jobs': [], 'workflows': [], 'parallelism': 3, 'running': 0,
                               'coordination': {'projects': [], 'tasks': [], 'decisions': []}})
write('aidev', 'usage', {'window_hours': 24.0, 'generated': T, 'runs': 19, 'accounts': [
    {'id': 'claude-01', 'provider': 'claude', 'label': 'Claude Max', 'five_hour': {'used': 72, 'resets': T + 5400, 'reset_since': None, 'observed': T - 60},
     'weekly': {'used': 41, 'resets': T + 302400, 'reset_since': None, 'observed': T - 60}, 'runs': 12},
    {'id': 'codex-01', 'provider': 'codex', 'label': 'Codex Pro', 'five_hour': {'used': 93, 'resets': T + 1800, 'reset_since': None, 'observed': T - 60},
     'weekly': None, 'runs': 5},
    {'id': 'gemini-01', 'provider': 'gemini', 'label': 'Gemini', 'five_hour': None, 'weekly': None, 'runs': 2},
]})


# ------------------------------------------------------------------ Cadence (MCP JSON-RPC answers)
def rpc(result, rid=1):
    return {'jsonrpc': '2.0', 'id': rid, 'result': result}


def tool(data):
    return rpc({'content': [{'type': 'text', 'text': 'summary'}], 'structuredContent': {'ok': True, 'data': data, 'summary': ['summary']}})


write('cadence', 'initialize', rpc({'protocolVersion': '2025-06-18', 'capabilities': {'tools': {}}, 'serverInfo': {'name': 'cadence', 'version': '1.0.0'}}))
item = lambda i, kind, title, **kw: {'id': i, 'kind': kind, 'title': title, **kw}
write('cadence', 'get_today', tool({
    'date': '2026-12-01', 'week': 'W49',
    'focus': [item('w:APP-341', 'work', 'Fix invoice PDF footer on A5', project='Export Invoice', done=True),
              item('t:12', 'todo', 'Call the CA about advance tax', area='Money'),
              item('w:TRK-88', 'work', 'Monthly returns check', project='Track-IT')],
    'focusSuggestions': [],
    'mustDo': [item('w:TRK-90', 'work', 'Renew the Track-IT API key', project='Track-IT', dueLabel='today'),
               item('t:15', 'todo', 'Pay electricity bill', area='Home', daysLate=2)],
    'inProgress': [item('w:CAD-12', 'work', 'Agenda rollover at midnight', project='Cadence', state='In progress')],
    'planned': [item('t:16', 'todo', 'Book train tickets', plannedOn='2026-12-01')],
    'fromYesterday': [item('t:9', 'todo', 'Clean the desk', moved=4)],
    'plan': {'done': 3, 'total': 8}, 'inboxUnread': 2, 'hiddenCount': 0,
}))
write('cadence', 'today-empty', tool({'date': '2026-12-01', 'week': 'W49', 'focus': [], 'focusSuggestions': [], 'mustDo': [], 'inProgress': [],
                                      'planned': [], 'fromYesterday': [], 'plan': {'done': 0, 'total': 0}, 'inboxUnread': 0, 'hiddenCount': 0}))
days = []
for i in range(7):
    d = (TODAY + timedelta(days=i)).isoformat()
    items = {0: [item('t:16', 'todo', 'Book train tickets'), item('w:TRK-90', 'work', 'Renew the Track-IT API key', project='Track-IT', dueLabel='today')],
             2: [item('w:APP-350', 'work', 'Ship ageing report', project='Export Invoice', dueLabel='Thu')],
             5: [item('t:20', 'todo', 'Weekly review')]}.get(i, [])
    day = {'date': d, 'items': items, 'markers': [{'label': 'Cycle 14 ends', 'project': 'APP'}] if i == 4 else [], 'repeats': []}
    if i == 0:
        day['checkin'] = {'total': None, 'partial': True}
    days.append(day)
write('cadence', 'get_agenda', tool({'week': {'label': 'W49', 'range': '30 Nov – 6 Dec'}, 'days': days, 'unscheduled': []}))
write('cadence', 'get_goals', tool({'periods': {'year': '2026', 'quarter': '2026-Q4', 'month': '2026-12', 'week': '2026-11-30'}, 'goals': [
    {'id': 'g1', 'horizon': 'year', 'period': '2026', 'title': 'Ship Track-IT 3.0', 'status': 'active', 'progress': 90, 'progressText': '90%', 'pace': 92},
    {'id': 'g2', 'horizon': 'quarter', 'period': 'Q4', 'title': 'Read 6 books', 'status': 'active', 'progress': 33, 'progressText': '2 of 6', 'pace': 68, 'behind': True},
    {'id': 'g3', 'horizon': 'week', 'period': 'W49', 'title': 'Exercise 4 times', 'status': 'active', 'progress': 25, 'progressText': '1 of 4', 'pace': 14},
]}))
write('cadence', 'get_scorecard', tool({'from': '2026-10-06', 'to': '2026-12-01', 'groupBy': 'week', 'streak': 6, 'total': {'total': 64},
                                        'rows': [{'period': f'2026-W{w}', 'label': f'W{w}', 'from': '', 'to': '', 'days': 7, 'logged': 5, 'total': t, 'averages': {}, 'missed': 2}
                                                 for w, t in [(42, 58), (43, 61), (44, None), (45, 66), (46, 70), (47, 63), (48, 68), (49, 71)]]}))

# ------------------------------------------------------------------ It's a Plan 1.11
write('itsaplan', 'me', {'authenticated': True, 'user': {'id': 'u_me', 'name': 'Owner', 'email': 'owner@example.test', 'emailVerified': True, 'image': None,
                                                         'createdAt': '2026-01-01T00:00:00Z', 'updatedAt': '2026-01-01T00:00:00Z', 'username': None, 'displayUsername': None}})


def issue(i, ident, title, prio, due, key, name, cycle=None):
    return {'id': i, 'sequenceNumber': int(ident.split('-')[1]), 'identifier': ident, 'title': title, 'columnId': 1, 'typeId': None,
            'initiativeId': None, 'cycleId': cycle, 'parentId': None, 'parent': None, 'assigneeUserId': 'u_me', 'delegateUserId': None,
            'priority': prio, 'dueDate': due, 'estimatePoints': None, 'estimateMinutes': None, 'loggedMinutes': 0, 'labelIds': [], 'archived': False,
            'createdAt': '2026-11-01T00:00:00Z', 'updatedAt': '2026-11-30T10:00:00Z', 'statusSince': '2026-11-30T10:00:00Z',
            'projectId': 1 if key == 'APP' else 2, 'projectRef': key.lower(), 'projectKey': key, 'projectName': name, 'teamName': 'Core'}


write('itsaplan', 'issues-started', [issue(11, 'APP-341', 'Fix invoice PDF footer on A5', 'high', '2026-12-03', 'APP', 'Export Invoice', 14),
                                     issue(12, 'TRK-88', 'Monthly returns check', None, None, 'TRK', 'Track-IT')])
write('itsaplan', 'issues-open', [issue(13, 'TRK-90', 'Renew the Track-IT API key', 'urgent', '2026-12-01', 'TRK', 'Track-IT'),
                                  issue(14, 'APP-338', 'Credit note numbering', 'medium', '2026-11-28', 'APP', 'Export Invoice', 14),
                                  issue(15, 'APP-350', 'Ship ageing report', 'low', '2026-12-03', 'APP', 'Export Invoice', 14),
                                  issue(16, 'TRK-95', 'Dark mode for charts', 'urgent', None, 'TRK', 'Track-IT'),
                                  issue(17, 'TRK-99', 'Tax report polish', 'low', '2026-12-20', 'TRK', 'Track-IT')])
write('itsaplan', 'issues-empty', [])
write('itsaplan', 'projects', [{'id': 1, 'key': 'APP', 'ref': 'app', 'name': 'Export Invoice'}, {'id': 2, 'key': 'TRK', 'ref': 'trk', 'name': 'Track-IT'}])


def note(i, typ, actor, title, seq, key, read, at):
    return {'id': i, 'type': typ, 'actorUserId': 'u_' + actor.lower(), 'actorName': actor, 'readAt': read, 'snoozedUntil': None, 'createdAt': at,
            'issueId': 100 + i, 'issueSeq': seq, 'issueTitle': title, 'issueStateType': 'started', 'issueCommentId': None, 'documentId': None,
            'documentTitle': None, 'documentIcon': None, 'documentCommentId': None, 'projectId': 1, 'projectKey': key, 'projectName': 'Export Invoice', 'fromState': None}


notes = [note(1, 'mentioned', 'Asha', 'Credit note numbering', 338, 'APP', None, '2026-12-01T04:10:00Z'),
         note(2, 'assigned', 'Ravi', 'Ship ageing report', 350, 'APP', None, '2026-11-30T12:00:00Z'),
         note(3, 'commented', 'Asha', 'Fix invoice PDF footer on A5', 341, 'APP', '2026-11-30T09:00:00Z', '2026-11-30T08:00:00Z')]
write('itsaplan', 'notifications', {'items': notes, 'nextCursor': None})
write('itsaplan', 'unread', {'unread': sum(n['readAt'] is None for n in notes)})
write('itsaplan', 'initiatives', {'items': [
    {'id': 1, 'projectId': 1, 'title': 'GST e-invoicing', 'description': '', 'status': 'active', 'ownerUserId': 'u_me', 'priority': 'high',
     'startDate': '2026-11-01', 'targetDate': '2026-12-10', 'position': 1, 'createdAt': '2026-11-01T00:00:00Z', 'updatedAt': '2026-11-30T00:00:00Z',
     'labelIds': [], 'progress': {'completed': 6, 'canceled': 1, 'total': 10}, 'health': 'at_risk'},
    {'id': 2, 'projectId': 1, 'title': 'Year-end reports', 'description': '', 'status': 'active', 'ownerUserId': 'u_me', 'priority': None,
     'startDate': '2026-12-01', 'targetDate': '2027-02-01', 'position': 2, 'createdAt': '2026-11-01T00:00:00Z', 'updatedAt': '2026-11-30T00:00:00Z',
     'labelIds': [], 'progress': {'completed': 0, 'canceled': 0, 'total': 4}, 'health': None},
], 'nextCursor': None})
write('itsaplan', 'cycles', [
    {'id': 14, 'projectId': 1, 'name': 'Cycle 14', 'goal': '', 'startDate': '2026-11-23', 'endDate': '2026-12-05', 'completedAt': None, 'status': 'active',
     'createdAt': '2026-11-20T00:00:00Z', 'updatedAt': '2026-11-30T00:00:00Z', 'progress': {'completed': 7, 'canceled': 1, 'total': 12},
     'projectRef': 'app', 'projectKey': 'APP', 'projectName': 'Export Invoice', 'teamName': 'Core'},
    {'id': 15, 'projectId': 1, 'name': 'Cycle 15', 'goal': '', 'startDate': '2026-12-07', 'endDate': '2026-12-19', 'completedAt': None, 'status': 'upcoming',
     'createdAt': '2026-11-20T00:00:00Z', 'updatedAt': '2026-11-30T00:00:00Z', 'progress': {'completed': 0, 'canceled': 0, 'total': 3},
     'projectRef': 'app', 'projectKey': 'APP', 'projectName': 'Export Invoice', 'teamName': 'Core'},
])

# ------------------------------------------------------------------ Home Assistant
st = lambda e, s, **a: {'entity_id': e, 'state': s, 'attributes': a, 'last_changed': '2026-12-01T03:00:00+00:00', 'last_updated': '2026-12-01T03:00:00+00:00'}
write('ha', 'states', [
    st('person.owner', 'home', friendly_name='Owner'), st('person.guest', 'not_home', friendly_name='Guest'),
    st('sensor.living_temperature', '23.4', friendly_name='Living room temperature', unit_of_measurement='°C', device_class='temperature'),
    st('sensor.living_humidity', '48', friendly_name='Living room humidity', unit_of_measurement='%', device_class='humidity'),
    st('sensor.outdoor_temperature', '17.9', friendly_name='Outdoor temperature', unit_of_measurement='°C', device_class='temperature'),
    st('media_player.living_tv', 'playing', friendly_name='Living room TV', media_title='Evening News', volume_level=0.35),
    st('update.home_assistant_core_update', 'on', friendly_name='Home Assistant Core update'),
    st('update.esphome_update', 'off', friendly_name='ESPHome update'),
    st('sensor.door_sensor_battery', '12', friendly_name='Front door sensor battery', unit_of_measurement='%', device_class='battery'),
    st('sensor.remote_battery', '64', friendly_name='Remote battery', unit_of_measurement='%', device_class='battery'),
    st('light.balcony', 'unavailable', friendly_name='Balcony light'),
    st('switch.heater', 'unavailable', friendly_name='Heater plug'),
    st('sensor.backup_last_successful_automatic_backup', '2026-11-30T21:30:00+00:00', friendly_name='Backup Last successful automatic backup', device_class='timestamp'),
])
hist = []
for e, base in (('sensor.living_temperature', 22.0), ('sensor.living_humidity', 50.0)):
    rows = []
    for h in range(0, 24 * 2):  # every 30 minutes for 24 h
        t = NOW - timedelta(hours=24) + timedelta(minutes=30 * h)
        rows.append({'entity_id': e, 'state': f'{base + (h % 8) * 0.2:.1f}', 'last_changed': t.isoformat()} if h else
                    {'entity_id': e, 'state': f'{base:.1f}', 'last_changed': t.isoformat(), 'attributes': {}})
    rows.insert(5, {'entity_id': e, 'state': 'unavailable', 'last_changed': (NOW - timedelta(hours=21, minutes=40)).isoformat()})
    hist.append(rows)
write('ha', 'history', hist)

# ------------------------------------------------------------------ Export Invoice
calendar_months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
invoice = {'data': {
    'period': {'from': '2026-04-01', 'to': '2026-12-01'}, 'comparisonPeriod': None, 'currency': 'INR', 'generatedAt': NOW.isoformat(),
    'sourceRevision': '2026-11-30T18:00:00+00:00', 'completeness': {'state': 'SOURCE_MODEL_LOADED', 'blockers': [], 'source': 'get_dashboard_analytics'},
    'facts': {
        'kpis': {'totalInvoicedPrimary': 85000, 'totalInvoicedSecondary': 0, 'totalIgstMtd': 0, 'totalIgstYtd': 198000, 'totalCgstSgstMtd': 0,
                 'totalCgstSgstYtd': 126000, 'statusCounts': {'draft': 2, 'verified': 4, 'paid': 61, 'outstanding': 7}, 'averageInvoiceValue': 56000,
                 'momGrowthPercent': (85 - 630) / 630 * 100, 'notes': {'count': 1, 'netAmount': -12000}},
        'revenueMonthly': [{'month': m, 'gst': g, 'export': x} for m, g, x in zip(calendar_months, [0, 0, 0, 210000, 180000, 240000, 260000, 220000, 300000, 280000, 320000, 45000],
                                                                                  [0, 0, 0, 150000, 210000, 190000, 230000, 250000, 260000, 240000, 310000, 40000])],
        'aging': [{'bucket': '0-30', 'count': 3, 'amount': 186000}, {'bucket': '31-60', 'count': 2, 'amount': 94000}, {'bucket': '60+', 'count': 2, 'amount': 41500}],
        'recentInvoices': [
            {'id': 'i1', 'invoiceNumber': 'EI/26-27/0071', 'type': 'EXPWP', 'status': 'verified', 'paymentStatus': 'unpaid', 'buyerName': 'Nordlicht Handelsgesellschaft mbH', 'total': 84000, 'date': '2026-11-30'},
            {'id': 'i2', 'invoiceNumber': 'EI/26-27/0070', 'type': 'TAX_INVOICE', 'status': 'verified', 'paymentStatus': 'partially_paid', 'buyerName': 'Kiran Traders', 'total': 36500, 'date': '2026-11-27'},
            {'id': 'i3', 'invoiceNumber': 'EI/26-27/0069', 'type': 'TAX_INVOICE', 'status': 'verified', 'paymentStatus': 'paid', 'buyerName': 'Shree Exports', 'total': 52000, 'date': '2026-11-21'},
        ],
    },
    'comparison': None}}
write('invoice', 'facts', invoice)
invoice['data']['facts']['aging'] = [
    {'bucket': 'CURRENT', 'count': 2, 'amount': 106000},
    {'bucket': '1-30', 'count': 1, 'amount': 80000},
    {'bucket': '31-60', 'count': 2, 'amount': 94000},
    {'bucket': '61-90', 'count': 1, 'amount': 30000},
    {'bucket': '90+', 'count': 1, 'amount': 11500},
]
invoice['data']['facts']['receivables'] = {'outstandingTotal': 321500, 'outstandingCount': 7, 'overdueTotal': 215500, 'overdueCount': 5}
write('invoice', 'facts-current', invoice)
write('invoice', 'facts-empty', {'data': {
    'period': {'from': '2026-04-01', 'to': '2026-12-01'}, 'comparisonPeriod': None, 'currency': 'INR', 'generatedAt': NOW.isoformat(), 'sourceRevision': None,
    'completeness': {'state': 'SOURCE_MODEL_LOADED', 'blockers': [], 'source': 'get_dashboard_analytics'},
    'facts': {'kpis': {'totalInvoicedPrimary': 0, 'totalInvoicedSecondary': 0, 'totalIgstMtd': 0, 'totalIgstYtd': 0, 'totalCgstSgstMtd': 0, 'totalCgstSgstYtd': 0,
                       'statusCounts': {'draft': 0, 'verified': 0, 'paid': 0, 'outstanding': 0}, 'averageInvoiceValue': 0, 'momGrowthPercent': 0,
                       'notes': {'count': 0, 'netAmount': 0}},
              'revenueMonthly': [{'month': m, 'gst': 0, 'export': 0} for m in calendar_months], 'aging': [{'bucket': '0-30', 'count': 0, 'amount': 0}, {'bucket': '31-60', 'count': 0, 'amount': 0}, {'bucket': '60+', 'count': 0, 'amount': 0}],
              'recentInvoices': []},
    'comparison': None}})

# ------------------------------------------------------------------ Home Server control center (GET /api/*)
# The control center's own shapes (src/collect.rs, storage.rs, integrations.rs, bin/collector.rs, config.rs). Times
# are Unix seconds. The interface, sensor, disk device, unit, image and address values are there to prove the reader
# leaves them behind.
T = int(EPOCH)
GIB = 1024 ** 3
write('homeserver', 'resources', {
    'observed_at': T, 'status': 'warning',
    'cpu': {'percent': 23.4, 'cores': 8, 'load': [1.12, 0.98, 0.87], 'status': 'healthy'},
    'memory': {'data': {'total': 16 * GIB, 'available': 6 * GIB, 'used': 10 * GIB, 'cached': 3 * GIB,
                        'swap_total': 8 * GIB, 'swap_used': GIB // 4, 'percent': 61.2}, 'status': 'healthy'},
    'temperature': {'celsius': 78.0, 'warning': 75.0, 'status': 'warning',
                    'sensors': [{'driver': 'coretemp', 'label': 'Package id 0', 'celsius': 78.0, 'cpu': True}]},
    'network': {'interfaces': [{'name': 'enp3s0', 'physical': True, 'selected': True, 'state': 'up',
                                'receive_bps': 182000.0, 'transmit_bps': 64000.0}],
                'receive_bps': 182000.0, 'transmit_bps': 64000.0, 'status': 'healthy'},
    'disk_io': [{'name': 'nvme0n1', 'read_bps': 1200.0, 'write_bps': 48000.0}],
    'uptime_seconds': 1234567.8, 'boot_time': T - 1234567,
    'pressure': {'cpu': {'some_avg10': 0.4}, 'memory': None, 'io': None}})
write('homeserver', 'storage', {'observed_at': T, 'status': 'warning', 'filesystems': [
    {'mount': '/', 'filesystem': 'btrfs', 'total': 500 * GIB, 'available': 262 * GIB, 'used': 238 * GIB, 'percent': 47.5, 'status': 'healthy'},
    {'mount': '/home', 'shared': True, 'filesystem': 'btrfs', 'reason': 'shared_filesystem_capacity'},
    {'mount': '/srv/media', 'filesystem': 'ext4', 'total': 3726 * GIB, 'available': 521 * GIB, 'used': 3205 * GIB, 'percent': 86.0, 'status': 'warning'}]})


def unit(sid, name, unit_name, manager, kind, active, substate, result, last, nxt, status):
    return {'id': sid, 'name': name, 'unit': unit_name, 'manager': manager, 'kind': kind, 'active': active, 'substate': substate,
            'result': result, 'last_run': last, 'next_run': nxt, 'status': status}


write('homeserver', 'services', {'observed_at': T, 'status': 'warning', 'services': [
    unit('forgejo', 'Forgejo', 'forgejo.service', 'system', 'notify', 'active', 'running', 'success', T - 3 * 86400, None, 'healthy'),
    unit('notes-sync', 'Notes sync', 'notes-sync.timer', 'user', 'timer', 'active', 'waiting', 'success', T - 3600, T + 1800, 'healthy'),
    unit('notes-api', 'Notes API', 'notes-api.service', 'user', 'simple', 'activating', 'auto-restart', 'exit-code', T - 120, None, 'warning'),
    {'id': 'media-scan', 'name': 'Media scan', 'unit': 'media-scan.service', 'manager': 'system', 'status': 'unknown',
     'reason': 'service_status_unavailable'}]})


def box(cid, name, image, state, text, status, required):
    return {'id': cid * 8, 'name': name, 'image': image, 'state': state, 'status_text': text, 'status': status, 'required': required}


write('homeserver', 'docker', {'observed_at': T, 'status': 'critical', 'running': 3, 'stopped': 1, 'unhealthy': 1, 'restarting': 0,
    'containers': [
        box('a1b2c3d4', 'forgejo', 'codeberg.example/forgejo/forgejo:9', 'running', 'Up 3 days (healthy)', 'healthy', True),
        box('b2c3d4e5', 'jellyfin', 'registry.example/jellyfin:10.10', 'running', 'Up 3 days', 'unknown', True),
        box('c3d4e5f6', 'ledger', 'registry.example/ledger:2', 'running', 'Up 2 hours (unhealthy)', 'critical', True),
        box('d4e5f6a7', 'old-test', 'registry.example/test:1', 'exited', 'Exited (0) 9 months ago', 'unknown', False)],
    'required_missing': ['vault']})
write('homeserver', 'backups', {'observed_at': T, 'status': 'critical', 'backups': [
    {'id': 'notes', 'name': 'Notes backup', 'manager': 'system', 'status': 'healthy', 'reason': 'covered',
     'evidence': {'last_attempt': T - 5 * 3600, 'last_success': T - 5 * 3600 + 300, 'result': 'success', 'verification': 'verified',
                  'verified_at': T - 5 * 3600 + 600, 'error_code': None},
     'execution': {'active': 'inactive', 'result': 'success', 'exit_status': 0, 'last_attempt': T - 5 * 3600, 'last_completion': T - 5 * 3600 + 300},
     'service': 'notes-backup.service', 'timer': 'notes-backup.timer', 'next_run': T + 19 * 3600,
     'actions': {'supported': True, 'can_start': False, 'running': False, 'destination': 'cloud'}},
    {'id': 'photos', 'name': 'Photos backup', 'manager': 'system', 'status': 'critical', 'reason': 'backup_failed',
     'evidence': {'last_attempt': T - 3600, 'last_success': T - 2 * 86400, 'result': 'failed', 'verification': None, 'verified_at': None,
                  'error_code': 'rclone_exit_7'},
     'execution': {'active': 'failed', 'result': 'exit-code', 'exit_status': 7, 'last_attempt': T - 3600, 'last_completion': T - 3500},
     'service': 'photos-backup.service', 'timer': 'photos-backup.timer', 'next_run': T + 20 * 3600}],
    'pending_backups': [{'id': 'forgejo-dump', 'name': 'Forgejo dump', 'manager': 'system', 'status': 'unknown', 'reason': 'not_yet_integrated',
                         'integration_note': 'not_yet_integrated', 'service': None, 'timer': None, 'schedule': None,
                         'execution': {'status': 'unknown'}, 'next_run': None}]})


def app(aid, name, icon, kind, service_id=None, container=None):
    return {'id': aid, 'name': name, 'description': name + ' for the house', 'url': f'https://home-server.example.ts.net/{aid}/',
            'icon': icon, 'enabled': True, 'service_id': service_id, 'container': container, 'kind': kind}


write('homeserver', 'applications', {'observed_at': T, 'allowed_origins': ['https://home-server.example.ts.net:8449'], 'applications': [
    app('forgejo', 'Forgejo', 'code', 'application', container='forgejo'),
    app('notes', 'Notes', 'notes', 'api', service_id='notes-api'),
    app('jellyfin', 'Jellyfin', 'music', 'application', container='jellyfin'),
    app('ledger', 'Ledger', 'ledger', 'application', container='ledger'),
    app('vault', 'Vault', 'home', 'application', container='vault'),
    app('monitor', 'System monitor', 'cpu', 'application')]})
# just after socket activation: the CPU and network counters have one sample, Docker's collector is not answering
write('homeserver/empty', 'resources', {
    'observed_at': T, 'status': 'unknown',
    'cpu': {'percent': None, 'cores': 4, 'load': [0.1, 0.2, 0.3], 'status': 'unknown'},
    'memory': {'data': {'total': 8 * GIB, 'available': 5 * GIB, 'used': 3 * GIB, 'cached': GIB, 'swap_total': 0, 'swap_used': 0,
                        'percent': 37.5}, 'status': 'healthy'},
    'temperature': {'celsius': None, 'warning': 80.0, 'status': 'unknown', 'sensors': []},
    'network': {'interfaces': [], 'receive_bps': None, 'transmit_bps': None, 'status': 'unknown'},
    'disk_io': [], 'uptime_seconds': None, 'boot_time': None, 'pressure': {'cpu': None, 'memory': None, 'io': None}})
write('homeserver/empty', 'storage', {'observed_at': T, 'status': 'healthy', 'filesystems': [
    {'mount': '/', 'filesystem': 'btrfs', 'total': 100 * GIB, 'available': 60 * GIB, 'used': 40 * GIB, 'percent': 40.0, 'status': 'healthy'},
    {'mount': '/home', 'shared': True, 'filesystem': 'btrfs', 'reason': 'shared_filesystem_capacity'}]})
write('homeserver/empty', 'services', {'observed_at': T, 'status': 'unknown', 'services': []})
write('homeserver/empty', 'docker', {'status': 'unknown', 'reason': 'docker_unavailable', 'observed_at': T})
write('homeserver/empty', 'backups', {'observed_at': T, 'status': 'unknown', 'backups': [], 'pending_backups': []})
write('homeserver/empty', 'applications', {'observed_at': T, 'allowed_origins': [], 'applications': []})

# ------------------------------------------------------------------ shared error answers
write('common', 'error-401', {'error': {'code': 'unauthorized', 'message': 'Invalid API key'}, 'requestId': 'req_fixture'})
write('common', 'error-429', {'error': {'code': 'rate_limited', 'message': 'Too many requests'}, 'requestId': 'req_fixture'})
print('fixtures written')
