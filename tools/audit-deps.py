"""Сверка разрешённых версий библиотек APK с базой OSV. Нужен интернет на сборочном Mac."""
import json
import re
import subprocess
import urllib.request

report = subprocess.check_output(
    ['./gradlew', '-q', ':app:dependencies', '--configuration', 'releaseRuntimeClasspath'],
    text=True,
)
if 'FAILED' in report:
    raise SystemExit('Не все зависимости разрешены')
packages = sorted({(name, actual or version) for name, version, actual in re.findall(
    r'--- ([\w.\-]+:[\w.\-]+):([\w.\-]+)(?: -> ([\w.\-]+))?', report)})
if not packages:
    raise SystemExit('Пустой список зависимостей')
queries = [{'package': {'name': name, 'ecosystem': 'Maven'}, 'version': version}
           for name, version in packages]
request = urllib.request.Request('https://api.osv.dev/v1/querybatch',
    headers={'Content-Type': 'application/json'}, data=json.dumps({'queries': queries}).encode())
with urllib.request.urlopen(request, timeout=30) as response:
    results = json.load(response)['results']
if len(results) != len(packages):
    raise SystemExit('Неполный ответ OSV')
for (package, version), result in zip(packages, results):
    print(package, version, ', '.join(v['id'] for v in result.get('vulns', [])))
print('Проверено пакетов:', len(results))
if any(v.get('vulns') or v.get('next_page_token') for v in results):
    raise SystemExit('Проверьте найденные уязвимости перед выпуском')
