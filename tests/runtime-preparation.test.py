"""编译并验证安装器共用的运行时准备逻辑与失败恢复界面。"""
import os
from pathlib import Path
import subprocess
import sys
import tempfile

root = Path(__file__).resolve().parents[1]
compiler = Path(os.environ['WINDIR'])/'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
with tempfile.TemporaryDirectory(dir=root/'artifacts') as directory:
    executable = Path(directory)/'RuntimePreparationTests.exe'
    subprocess.run([compiler, '/nologo', '/target:exe', '/platform:x64', '/main:RuntimePreparationTests',
                    '/out:'+str(executable), '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll',
                    '/r:System.Net.Http.dll', '/r:System.Web.Extensions.dll',
                    root/'installer/RuntimePreparation.cs', root/'installer/RuntimePreparationWindow.cs',
                    root/'tests/RuntimePreparationTests.cs'], check=True)
    subprocess.run([executable, root/'artifacts', *sys.argv[1:]], check=True, timeout=360)
