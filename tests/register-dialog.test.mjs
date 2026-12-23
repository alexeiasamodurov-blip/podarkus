import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {JSDOM} from 'jsdom';
import {mountAuth} from '../src/auth-ui.js';

test('registration keeps both password fields through Enter, outside clicks and cancel',async()=>{
  const dom=new JSDOM(await readFile(new URL('../index.html',import.meta.url),'utf8'),{runScripts:'dangerously',url:'https://site.test'});
  const w=dom.window,d=w.document;
  try {
    w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
    w.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new w.Event('close'));};
    mountAuth(d).connect({},null);
    d.querySelector('#register-button').click();
    const modal=d.querySelector('#auth-dialog'),form=d.querySelector('#auth-form');
    const first=form.elements.namedItem('password'),repeat=form.elements.namedItem('confirmation');
    first.value='example-test-password';
    assert.equal(first.dispatchEvent(new w.KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true})),false);
    assert.equal(d.activeElement,repeat);
    repeat.value=first.value;
    modal.dispatchEvent(new w.MouseEvent('click',{bubbles:true,clientX:700,clientY:100}));
    assert(modal.open);
    assert.equal(modal.dispatchEvent(new w.Event('cancel',{cancelable:true})),false);
    assert.equal(repeat.value,'example-test-password');
    modal.querySelector('.close-dialog').click();
    assert(!modal.open);
    assert.equal(first.value,'');assert.equal(repeat.value,'');
    assert.equal(modal.dispatchEvent(new w.Event('cancel',{cancelable:true})),true);
  } finally {w.close();}
});
